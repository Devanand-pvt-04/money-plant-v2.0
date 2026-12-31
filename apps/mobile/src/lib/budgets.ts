import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  addMonths,
  averageSpend,
  breakdown,
  budgetPace,
  budgetSettings,
  budgetTotal,
  carryQuestions,
  countedBudgets,
  coverPlan,
  currencyInfo,
  dateKey,
  monthBounds,
  monthElapsed,
  monthOf,
  paise,
  rollUp,
  runningTotals,
  spentThrough,
  suggestBudget,
  suggestionStep,
  withCarries,
  absorbDebts,
  capPlan,
  carryPreview,
  debtClearsBy,
  monthsToKeep,
  changeStartsFrom,
  resettleCarry,
  resettleCover,
  reviewWindowOpen,
  type CarryDebt,
  type CoverLine,
  type CoverRecord,
  type MonthKey,
  type BudgetSetting,
  type CurrencyCode,
  type DateKey,
  type Pace,
  type Paise,
  type SpendBreakdown,
} from '@money-plant/core';
import { groupPlaces, type Place } from '@money-plant/categoriser';
import { budgetCarries, budgets, postings, transactions } from '@money-plant/db-schema';
import { cleanCounterparty } from '@money-plant/parser';
import { formatAmount, formatMonth } from '@/components/format';
import { flatten, listCategories, type CategoryNode } from './categories';
import { getDb } from './db';
import { homeCurrency } from './home-currency';
import { homeConverter } from './home-money';
import { notifyLedgerChange } from './events';
import { derivedId } from './ids';
import { kvGet, kvSet } from './kv';
import { listTransactions } from './ledger';
import { listRecurring } from './recurring';
import { notify } from './notifications';
import { addChangeNotes, reviewEarly } from './review-window';

/** An amount in the home currency, exact without ".00" noise. */
const rupees = (amount: number) => formatAmount(amount, homeCurrency());

const now = () => new Date().toISOString();

export function currentMonth(): MonthKey {
  return monthOf(new Date());
}

/** Days left in the current month, today included; null for any other month. */
export function daysLeft(month: MonthKey): number | null {
  if (month !== currentMonth()) return null;
  const today = new Date();
  return new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1;
}

/**
 * Spending per category in a month: postings on spending categories, refunds
 * subtracted. In the home currency, each entry at its own day's rate
 * (decision 0017); entries whose rate isn't known yet go in `missing`.
 */
async function spendByCategory(month: MonthKey, spending: ReadonlySet<string>, missing?: Set<CurrencyCode>, leaveOut?: ReadonlySet<string>): Promise<Map<string, Paise>> {
  const db = await getDb();
  const { start, end } = monthBounds(month);
  const rows = db
    .select({ accountId: postings.accountId, amount: postings.amountPaise, currency: postings.currency, occurredAt: transactions.occurredAt, transactionId: postings.transactionId })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    // A UPI payment nobody knows went through isn't spent yet (decision 0063).
    .where(and(isNull(transactions.deletedAt), gte(transactions.occurredAt, start), lt(transactions.occurredAt, end), sql`coalesce(${transactions.reviewReason}, '') <> 'payment_unconfirmed'`))
    .all()
    .filter((row) => spending.has(row.accountId) && !leaveOut?.has(row.transactionId));
  const converter = await homeConverter(rows);
  const totals = new Map<string, number>();
  for (const row of rows) {
    const amount = converter.toHome(row.amount, row.currency, row.occurredAt);
    if (amount === null) continue;
    totals.set(row.accountId, (totals.get(row.accountId) ?? 0) + amount);
  }
  for (const currency of converter.missing) missing?.add(currency);
  return new Map([...totals].map(([id, amount]) => [id, paise(amount)]));
}

export interface BudgetLine {
  category: CategoryNode | null;
  /** Spent this month, sub-categories included (CAT-5). */
  spent: Paise;
  limit: Paise | null;
  /** The every-month default and this month's override behind `limit`. */
  setting: BudgetSetting;
  pace: Pace | null;
  /** A sub-category whose parent has the budget: it counts there, not on its own (BUD-1). */
  inParentBudget: boolean;
  /** BUD-5: last month's leftover carried into `limit`, or null. */
  carriedIn: Paise | null;
  /** BUD-5: earlier overspends taken off `limit` this month, or null. */
  takenOff: Paise | null;
  /** BUD-5: overspends taken off this month or still to come off later. */
  overspends: OverspendDebt[];
}

/** BUD-5 (decision 0034): an overspend coming off a category's budgets. */
export interface OverspendDebt {
  /** The carry row; changing its plan stops it and starts a row that continues it. */
  id: string;
  /** The month that went over. */
  from: MonthKey;
  /** The first month this row comes off. */
  into: MonthKey;
  /** Taken off the month in view. */
  taken: Paise;
  /** Still to come off after the month in view. */
  left: Paise;
  /** The last month it comes off, with today's budgets; null when no budget ahead takes it all. */
  clearsBy: MonthKey | null;
  /** Null as needed, else equal parts over that many months. */
  spread: number | null;
}

export interface MonthOverview {
  month: MonthKey;
  elapsed: number;
  /**
   * The month's total: the sum of the category budgets against what was spent
   * in those categories. With no budgets set, all spending and no limit.
   */
  overall: BudgetLine;
  /** Spent in categories without a budget; shown apart, not against the total (BUD-1). */
  outside: Paise;
  /** Top-level spending categories, each followed by its sub-categories. */
  lines: BudgetLine[];
  /** Invested or withdrawn as cash: shown, but not counted as spending. */
  moved: { category: CategoryNode; amount: Paise }[];
  /** Currencies whose entries are left out because their rate isn't known yet (NW-7). */
  missingRates: CurrencyCode[];
}

/**
 * Money that leaves an account without being spent: investing it, or taking it
 * out as cash (whose spends are logged from the Cash account). These stay
 * categories the user can pick, but don't count toward spending or budgets.
 */
const NOT_SPENDING = new Set(['investments', 'cash']);

const isSpending = (category: CategoryNode) => !NOT_SPENDING.has((category.key ?? '').split('.')[0]!);

/**
 * Decision 0063: the categories every screen counts, so "Spent" and "In"
 * read the same on Home, Budgets, Activity and Ask: spending categories (not
 * money moved to investments or cash) and income categories, by id.
 */
export function countedCategories(all: readonly CategoryNode[]): { spending: Set<string>; income: Set<string> } {
  return {
    spending: new Set(all.filter((c) => c.flow === 'expense' && isSpending(c)).map((c) => c.id)),
    income: new Set(all.filter((c) => c.flow === 'income').map((c) => c.id)),
  };
}

async function spendingTree() {
  const expense = (await listCategories()).filter((c) => c.flow === 'expense');
  const tree = expense.filter(isSpending);
  const all = flatten(tree);
  const moved = expense.filter((c) => !isSpending(c));
  return { tree, all, moved, ids: new Set(all.map((c) => c.id)), parents: new Map(all.map((c) => [c.id, c.parentId])) };
}

/** The spending categories, sub-categories included: what "spent" counts (investments and cash moves are not). */
export async function spendingCategoryIds(): Promise<Set<string>> {
  return (await spendingTree()).ids;
}

/** What left the user's accounts this month as investments or cash, per top-level category. */
async function movedThisMonth(month: MonthKey, moved: CategoryNode[]): Promise<{ category: CategoryNode; amount: Paise }[]> {
  const all = flatten(moved);
  const totals = rollUp(await spendByCategory(month, new Set(all.map((c) => c.id))), new Map(all.map((c) => [c.id, c.parentId])));
  return moved.map((category) => ({ category, amount: totals.get(category.id) ?? paise(0) })).filter((m) => m.amount > 0);
}

/**
 * HOME-1: money in this month, from postings on income categories. Transfers
 * between the user's accounts and IOU repayments never touch a category, so
 * they are left out; refunds sit on spending categories and reduce spending.
 */
export async function incomeThisMonth(month: MonthKey): Promise<Paise> {
  const income = flatten((await listCategories()).filter((c) => c.flow === 'income'));
  const totals = await spendByCategory(month, new Set(income.map((c) => c.id)));
  // Income categories are credited, so their postings are negative.
  return paise(-[...totals.values()].reduce((sum, amount) => sum + amount, 0));
}

/**
 * HOME-6: everything spent in a month on spending categories, budgeted or not,
 * in the home currency. NW-8 leaves out entries with an open dispute (HOME-7).
 */
export async function spendingInMonth(month: MonthKey, leaveOut?: ReadonlySet<string>): Promise<Paise> {
  const { tree, ids, parents } = await spendingTree();
  const spent = rollUp(await spendByCategory(month, ids, undefined, leaveOut), parents);
  return paise(tree.reduce((sum, root) => sum + (spent.get(root.id) ?? 0), 0));
}

/**
 * NW-8 (decision 0065): a month's own total per expense category (not rolled
 * up to parents), money moved to investments and cash included, in the home
 * currency, leaving out `leaveOut`'s entries.
 */
export async function expenseByCategory(month: MonthKey, leaveOut?: ReadonlySet<string>): Promise<Map<string, Paise>> {
  const expense = flatten((await listCategories()).filter((c) => c.flow === 'expense'));
  return spendByCategory(month, new Set(expense.map((c) => c.id)), undefined, leaveOut);
}

function budgetRows(db: Awaited<ReturnType<typeof getDb>>) {
  return db
    .select()
    .from(budgets)
    .where(isNull(budgets.deletedAt))
    .all()
    .flatMap((row) => (row.limitPaise === null ? [] : [{ month: row.month, categoryId: row.categoryAccountId, limit: paise(row.limitPaise) }]));
}

const NO_SETTING: BudgetSetting = { default: null, override: null, limit: null };

type CarryRow = typeof budgetCarries.$inferSelect;

function carryRowsAll(db: Awaited<ReturnType<typeof getDb>>): CarryRow[] {
  return db.select().from(budgetCarries).where(isNull(budgetCarries.deletedAt)).all();
}

/** BUD-5: every answer to a month's carry question, keyed by category; zero is "Leave it". Rows continuing an earlier overspend aren't answers. */
function carryAnswers(rows: readonly CarryRow[], month: MonthKey): Map<string, CarryRow> {
  return new Map(rows.filter((r) => r.month === month && r.continuesId === null).map((r) => [r.categoryAccountId, r]));
}

/** How far ahead overspends are followed to say when they clear. */
const DEBT_HORIZON = 120;

/**
 * BUD-5: what carries do to one month's counted budgets. A leftover carried in
 * adds to its month; overspends come off month after month, as each budget
 * allows or spread, until cleared or stopped (absorbDebts).
 */
function applyCarries(
  month: MonthKey,
  base: ReadonlyMap<string, Paise>,
  rows: readonly CarryRow[],
  countedIn: (m: MonthKey) => ReadonlyMap<string, Paise>,
): { limits: Map<string, Paise>; carriedIn: Map<string, Paise>; takenOff: Map<string, Paise>; overspends: Map<string, OverspendDebt[]> } {
  const carriedIn = new Map<string, Paise>();
  const positive = (m: MonthKey, id: string) => {
    const row = rows.find((r) => r.month === m && r.categoryAccountId === id && r.continuesId === null && r.amountPaise > 0);
    return row ? row.amountPaise : 0;
  };
  for (const id of base.keys()) {
    const carried = positive(month, id);
    if (carried > 0) carriedIn.set(id, paise(carried));
  }
  const limits = withCarries(base, carriedIn);
  const takenOff = new Map<string, Paise>();
  const overspends = new Map<string, OverspendDebt[]>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const origin = (row: CarryRow): MonthKey => {
    let at = row;
    for (let hops = 0; at.continuesId && byId.has(at.continuesId) && hops < 50; hops++) at = byId.get(at.continuesId)!;
    return addMonths(at.month, -1);
  };
  const next = addMonths(month, 1);
  const categories = new Set(rows.filter((r) => r.amountPaise < 0).map((r) => r.categoryAccountId));
  for (const id of categories) {
    const own = rows.filter((r) => r.categoryAccountId === id && r.amountPaise < 0 && r.month <= next);
    if (own.length === 0) continue;
    const debts: CarryDebt[] = own.map((r) => ({ id: r.id, into: r.month, amount: paise(-r.amountPaise), spread: r.spreadMonths, stoppedFrom: r.stoppedFrom }));
    const room = (m: MonthKey) => {
      const budget = countedIn(m).get(id);
      return budget === undefined ? null : Math.max(0, budget + positive(m, id));
    };
    const months = absorbDebts(debts, room, addMonths(month, DEBT_HORIZON));
    const now = months.get(month);
    const taken = now ? [...now.taken.values()].reduce((sum, v) => sum + v, 0) : 0;
    if (taken > 0 && limits.has(id)) {
      takenOff.set(id, paise(taken));
      limits.set(id, paise(limits.get(id)! - taken));
    }
    const list: OverspendDebt[] = [];
    for (const row of own) {
      const takenNow = now?.taken.get(row.id) ?? paise(0);
      const left = row.month > month ? paise(-row.amountPaise) : (now?.left.get(row.id) ?? paise(0));
      const stopped = row.stoppedFrom !== null && row.stoppedFrom <= next;
      if (takenNow === 0 && (left === 0 || stopped)) continue;
      list.push({ id: row.id, from: origin(row), into: row.month, taken: takenNow, left: stopped ? paise(0) : left, clearsBy: debtClearsBy(row.id, months), spread: row.spreadMonths });
    }
    if (list.length > 0) overspends.set(id, list);
  }
  return { limits, carriedIn, takenOff, overspends };
}

/** BUD-1: the budgets that count in any month, before carries, worked out once per month. */
function countedLookup(rows: ReturnType<typeof budgetRows>, ids: ReadonlySet<string>, parents: ReadonlyMap<string, string | null>) {
  const cache = new Map<MonthKey, Map<string, Paise>>();
  return (m: MonthKey) => {
    let found = cache.get(m);
    if (!found) {
      const own = new Map<string, Paise>();
      for (const [key, setting] of budgetSettings(rows, m)) if (setting.limit !== null && ids.has(key)) own.set(key, setting.limit);
      found = countedBudgets(own, parents);
      cache.set(m, found);
    }
    return found;
  };
}

/** How many months a carry's preview looks ahead. */
const PREVIEW_MONTHS = 12;

/**
 * BUD-5: a category's budget in each month from `into`, after older
 * overspends have come off, leaving out the answer to `into`'s own carry
 * question (and rows continuing it): what that answer has to work with.
 * Null in a month with no budget for the category.
 */
function budgetsAhead(
  categoryId: string,
  into: MonthKey,
  rows: readonly CarryRow[],
  countedIn: (m: MonthKey) => ReadonlyMap<string, Paise>,
): { month: MonthKey; budget: Paise | null }[] {
  const own = rows.find((r) => r.month === into && r.categoryAccountId === categoryId && r.continuesId === null);
  const others = rows.filter((r) => r.categoryAccountId === categoryId && r !== own && (own === undefined || r.continuesId !== own.id));
  const positive = (m: MonthKey) => others.find((r) => r.month === m && r.continuesId === null && r.amountPaise > 0)?.amountPaise ?? 0;
  const room = (m: MonthKey) => {
    const budget = countedIn(m).get(categoryId);
    return budget === undefined ? null : Math.max(0, budget + positive(m));
  };
  const until = addMonths(into, PREVIEW_MONTHS - 1);
  const debts: CarryDebt[] = others
    .filter((r) => r.amountPaise < 0 && r.month <= until)
    .map((r) => ({ id: r.id, into: r.month, amount: paise(-r.amountPaise), spread: r.spreadMonths, stoppedFrom: r.stoppedFrom }));
  const months = debts.length > 0 ? absorbDebts(debts, room, until) : new Map();
  const result: { month: MonthKey; budget: Paise | null }[] = [];
  for (let i = 0; i < PREVIEW_MONTHS; i++) {
    const month = addMonths(into, i);
    const budget = room(month);
    const taken = [...(months.get(month)?.taken.values() ?? [])].reduce((sum: number, v: number) => sum + v, 0);
    result.push({ month, budget: budget === null ? null : paise(Math.max(0, budget - taken)) });
  }
  return result;
}

/** BUD-1 and BUD-2: spend against budget for every spending category in a month. */
export async function monthOverview(month: MonthKey): Promise<MonthOverview> {
  const db = await getDb();
  const { tree, ids, parents, moved } = await spendingTree();
  const missing = new Set<CurrencyCode>();
  const spent = rollUp(await spendByCategory(month, ids, missing), parents);
  const settings = budgetSettings(budgetRows(db), month);
  const limits = new Map<string, Paise>();
  for (const [key, setting] of settings) if (setting.limit !== null && ids.has(key)) limits.set(key, setting.limit);
  const base = countedBudgets(limits, parents);
  // BUD-5: leftovers carried in and overspends coming off, where the user chose to carry them.
  const countedIn = countedLookup(budgetRows(db), ids, parents);
  const carried = applyCarries(month, base, carryRowsAll(db), countedIn);
  const counted = carried.limits;
  const allSpending = paise(tree.reduce((sum, root) => sum + (spent.get(root.id) ?? 0), 0));
  const total = budgetTotal(counted, spent, allSpending);
  const elapsed = month === currentMonth() ? monthElapsed(month, new Date()) : month < currentMonth() ? 1 : 0;
  const line = (category: CategoryNode): BudgetLine => {
    const amount = spent.get(category.id) ?? paise(0);
    const setting = settings.get(category.id) ?? NO_SETTING;
    const limit = counted.get(category.id) ?? null;
    const inParentBudget = category.parentId !== null && counted.has(category.parentId);
    return {
      category,
      spent: amount,
      limit,
      setting,
      pace: limit === null ? null : budgetPace(amount, limit, elapsed),
      inParentBudget,
      carriedIn: carried.carriedIn.get(category.id) ?? null,
      takenOff: carried.takenOff.get(category.id) ?? null,
      overspends: carried.overspends.get(category.id) ?? [],
    };
  };
  return {
    month,
    elapsed,
    overall: {
      category: null,
      spent: total.spent,
      limit: total.limit,
      setting: NO_SETTING,
      pace: total.limit === null ? null : budgetPace(total.spent, total.limit, elapsed),
      inParentBudget: false,
      carriedIn: null,
      takenOff: null,
      overspends: [],
    },
    outside: total.outside,
    lines: tree.flatMap((root) => [line(root), ...root.children.map(line)]),
    moved: await movedThisMonth(month, moved),
    missingRates: [...missing],
  };
}

export interface CarryChoice {
  category: CategoryNode;
  /** BUD-6: for a sub-category's overspend, what its siblings' unanswered leftovers could cover first; null when nothing. */
  cover: CoverOption | null;
  /** The month the carry lands in: the month after the one reviewed. */
  into: MonthKey;
  /** What it would carry now: left over (positive) or over (negative). */
  amount: Paise;
  /** What the user chose: the carried amount (it follows the month's numbers while asked, decision 0043), 0 to leave it, null not yet. */
  answer: Paise | null;
  /** For an overspend taken off: null as needed, else equal parts over that many months. */
  spread: number | null;
  /** Decision 0044: the category's budget in `into` before any carry, and its every-month budget, for showing what each choice does. */
  nextBudget: Paise;
  everyMonth: Paise;
  /**
   * BUD-5: the budget in each month from `into` after older overspends have
   * come off, before this answer: what each choice is previewed against.
   */
  ahead: { month: MonthKey; budget: Paise | null }[];
}

/**
 * BUD-5 (decision 0034): the carry questions for `from`, asked only while the
 * month after it is the current month. One per category budgeted in both
 * months that didn't land exactly on its budget. Pass the two overviews when
 * the caller already has them.
 */
export async function carryChoices(from: MonthKey, loaded: { from?: MonthOverview; into?: MonthOverview } = {}): Promise<CarryChoice[]> {
  const into = addMonths(from, 1);
  // Decision 0043: also for this month in its last hours, when the user chose to start the review early.
  if (into !== currentMonth() && !(from === currentMonth() && reviewWindowOpen(from, new Date(), reviewEarly()))) return [];
  const [before, after] = await Promise.all([loaded.from ?? monthOverview(from), loaded.into ?? monthOverview(into)]);
  const counted = (o: MonthOverview) => o.lines.filter((l) => l.limit !== null && !l.category!.system);
  const limits = new Map(counted(before).map((l) => [l.category!.id, l.limit!]));
  const spent = new Map(before.lines.map((l) => [l.category!.id, l.spent]));
  const next = new Set(counted(after).map((l) => l.category!.id));
  const db = await getDb();
  const carryRows = carryRowsAll(db);
  const answers = carryAnswers(carryRows, into);
  const { ids, parents } = await spendingTree();
  const countedIn = countedLookup(budgetRows(db), ids, parents);
  const byId = new Map(before.lines.map((l) => [l.category!.id, l.category!]));
  const questions = carryQuestions(limits, spent, next);
  // BUD-6: a leftover can cover a sibling's overspend only while its own question is open.
  const open = new Set(questions.filter((q) => q.amount > 0 && !answers.has(q.categoryId)).map((q) => q.categoryId));
  return questions.map((q) => {
    const row = answers.get(q.categoryId);
    const cover = !row && q.amount < 0 ? coverOption(before, q.categoryId, open) : null;
    const setting = after.lines.find((l) => l.category?.id === q.categoryId)?.setting;
    return {
      category: byId.get(q.categoryId)!,
      cover,
      into,
      amount: q.amount,
      answer: row ? paise(row.amountPaise) : null,
      spread: row?.spreadMonths ?? null,
      nextBudget: setting?.limit ?? paise(0),
      everyMonth: setting?.default ?? setting?.limit ?? paise(0),
      ahead: budgetsAhead(q.categoryId, into, carryRows, countedIn),
    };
  });
}

/**
 * BUD-5: answers carry questions: carry each amount as it stands now, or with
 * `leave`, carry nothing. An overspend taken off comes off as needed, or in
 * equal parts over `spread` months. Answering again replaces any change of
 * plan made since.
 */
export async function answerCarries(choices: readonly CarryChoice[], leave = false, spread: number | null = null): Promise<void> {
  if (choices.length === 0) return;
  const db = await getDb();
  const rows = await Promise.all(
    choices.map(async (c) => ({
      id: await derivedId(`carry:${c.into}:${c.category.id}`),
      month: c.into,
      categoryAccountId: c.category.id,
      amountPaise: leave ? 0 : c.amount,
      spreadMonths: !leave && c.amount < 0 ? spread : null,
      stoppedFrom: null,
      continuesId: null,
    })),
  );
  db.transaction((t) => {
    for (const row of rows) {
      const values = { ...row, deletedAt: null, dirty: 1 };
      t.insert(budgetCarries)
        .values({ ...values, createdAt: now() })
        .onConflictDoUpdate({ target: budgetCarries.id, set: { ...values, rev: sql`${budgetCarries.rev} + 1` } })
        .run();
      t.update(budgetCarries)
        .set({ deletedAt: now(), dirty: 1, rev: sql`${budgetCarries.rev} + 1` })
        .where(and(eq(budgetCarries.continuesId, row.id), isNull(budgetCarries.deletedAt)))
        .run();
    }
  });
  notifyLedgerChange();
}

/**
 * BUD-5: changes how what's left of an overspend comes off, from next month
 * on: as needed (null) or in equal parts over `spread` months. What came off
 * up to this month stays as it was: the row stops after this month and a new
 * row continues it with the rest.
 */
export async function changeOverspend(debt: OverspendDebt, spread: number | null): Promise<void> {
  const db = await getDb();
  const next = addMonths(currentMonth(), 1);
  const row = db.select().from(budgetCarries).where(eq(budgetCarries.id, debt.id)).get();
  if (!row) return;
  const bump = { dirty: 1, rev: sql`${budgetCarries.rev} + 1` };
  if (row.month >= next) {
    // Not started yet: change it in place.
    db.update(budgetCarries).set({ spreadMonths: spread, ...bump }).where(eq(budgetCarries.id, row.id)).run();
  } else if (debt.left > 0) {
    const id = await derivedId(`carry:rest:${row.id}:${next}`);
    const values = { month: next, categoryAccountId: row.categoryAccountId, amountPaise: -debt.left, spreadMonths: spread, stoppedFrom: null, continuesId: row.id, deletedAt: null, dirty: 1 };
    db.transaction((t) => {
      t.update(budgetCarries).set({ stoppedFrom: next, ...bump }).where(eq(budgetCarries.id, row.id)).run();
      t.insert(budgetCarries)
        .values({ id, ...values, createdAt: now() })
        .onConflictDoUpdate({ target: budgetCarries.id, set: { ...values, rev: sql`${budgetCarries.rev} + 1` } })
        .run();
    });
  }
  notifyLedgerChange();
}

/** BUD-5: stops carrying what's left of an overspend from next month on; what already came off stays. */
export async function stopOverspend(debt: OverspendDebt): Promise<void> {
  const db = await getDb();
  const next = addMonths(currentMonth(), 1);
  db.update(budgetCarries)
    .set({ stoppedFrom: debt.into > next ? debt.into : next, dirty: 1, rev: sql`${budgetCarries.rev} + 1` })
    .where(eq(budgetCarries.id, debt.id))
    .run();
  notifyLedgerChange();
}

/** BUD-5: what taking an overspend off as `spread` says would leave in the months ahead (carryPreview). */
export function previewOverspend(choice: CarryChoice, spread: number | null) {
  return carryPreview(choice.ahead, paise(Math.abs(choice.amount)), spread);
}

const shortMonth = (month: MonthKey) => formatMonth(month).split(' ')[0]!;

/** BUD-5: how an overspend comes off, for a sheet or a note. */
export function spreadText(spread: number | null): string {
  return spread === null ? 'as each budget allows' : `over ${spread} months`;
}

/** BUD-5: what carries did to a month's budget, for under its bar; null when nothing. */
export function carryText(line: BudgetLine, month: MonthKey): string | null {
  const parts: string[] = [];
  if (line.carriedIn !== null) parts.push(`Includes ${rupees(line.carriedIn)} carried from ${shortMonth(addMonths(month, -1))}`);
  if (line.takenOff !== null) {
    const origins = [...new Set(line.overspends.filter((d) => d.taken > 0).map((d) => d.from))];
    parts.push(`${rupees(line.takenOff)} taken off for ${origins.length === 1 ? `${shortMonth(origins[0]!)}'s overspend` : 'earlier overspends'}`);
  }
  const left = line.overspends.reduce((sum, d) => sum + d.left, 0);
  if (left > 0) {
    const ends = line.overspends.filter((d) => d.left > 0).map((d) => d.clearsBy);
    const last = ends.includes(null) ? null : ends.reduce((a, b) => (a! > b! ? a : b));
    parts.push(`${rupees(paise(left))} more ${last ? `comes off by ${shortMonth(last)}` : 'to come off'}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** BUD-6 (decision 0041): moving part of a month's budget from sub-categories with money left to one that went over. */
export interface CoverOption {
  month: MonthKey;
  category: CategoryNode;
  /** How far over it is. */
  over: Paise;
  /** Its own budget for the month, before carries. */
  base: Paise;
  from: { category: CategoryNode; amount: Paise; base: Paise }[];
  /** What the siblings cover, at most `over`. */
  total: Paise;
}

/**
 * BUD-6: how a sub-category's overspend in `overview`'s month could be
 * covered from its siblings with budgets and money left (only those in
 * `allowed`, when given). Null when it isn't an over sub-category or no
 * sibling has anything to give. A budget set for a month stays above zero,
 * so a sibling keeps at least one unit of the currency.
 */
export function coverOption(overview: MonthOverview, categoryId: string, allowed?: ReadonlySet<string>): CoverOption | null {
  const target = overview.lines.find((l) => l.category?.id === categoryId);
  const parentId = target?.category?.parentId;
  if (!target || !parentId || target.limit === null || target.setting.limit === null || target.spent <= target.limit) return null;
  const unit = 10 ** currencyInfo(homeCurrency()).decimals;
  const siblings = overview.lines.filter(
    (l) => l.category!.parentId === parentId && l.category!.id !== categoryId && l.limit !== null && l.setting.limit !== null && (!allowed || allowed.has(l.category!.id)),
  );
  const over = paise(target.spent - target.limit);
  const plan = coverPlan(
    over,
    siblings.map((l) => ({ categoryId: l.category!.id, room: paise(l.limit! - l.spent), base: paise(Math.max(0, l.setting.limit! - unit)) })),
  );
  if (plan.length === 0) return null;
  const byId = new Map(siblings.map((l) => [l.category!.id, l]));
  const from = plan.map((p) => ({ category: byId.get(p.categoryId)!.category!, amount: p.amount, base: byId.get(p.categoryId)!.setting.limit! }));
  return { month: overview.month, category: target.category!, over, base: target.setting.limit, from, total: paise(plan.reduce((sum, p) => sum + p.amount, 0)) };
}

/** BUD-6 (decision 0056): the cover cut down to `amount` (at most its total), from the siblings with the most left first. */
export function capCover(option: CoverOption, amount: Paise): CoverOption {
  const from = capPlan(option.from, Math.min(amount, option.total));
  return { ...option, from, total: paise(from.reduce((sum, f) => sum + f.amount, 0)) };
}

/** BUD-6: "Groceries" or "Groceries and Snacks", for what covers an overspend. */
export function coverNames(option: CoverOption): string {
  const names = option.from.map((f) => f.category.name);
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * BUD-6: covers the overspend by changing that month only: the over
 * sub-category's budget goes up by what the siblings give and theirs go down
 * by the same, so the category's total stays the same. Undone by resetting
 * each to its every-month budget.
 */
export async function coverOverspend(option: CoverOption): Promise<void> {
  await setBudget(option.month, option.category.id, paise(option.base + option.total));
  for (const f of option.from) await setBudget(option.month, f.category.id, paise(f.base - f.amount));
}

export type BudgetConflict =
  | { kind: 'children'; names: string[]; sum: Paise }
  | { kind: 'parent'; name: string };

/**
 * BUD-1: what setting a budget on `categoryId` would replace. A parent
 * budget replaces its sub-categories' budgets (`sum` is their every-month
 * total, offered as the parent's amount); a sub-category budget replaces
 * its parent's.
 */
export async function budgetConflict(categoryId: string): Promise<BudgetConflict | null> {
  const db = await getDb();
  const { all } = await spendingTree();
  const category = all.find((c) => c.id === categoryId);
  if (!category) return null;
  const rows = budgetRows(db);
  if (category.parentId === null) {
    const children = all.filter((c) => c.parentId === categoryId && rows.some((r) => r.categoryId === c.id));
    if (children.length === 0) return null;
    const sum = rows.filter((r) => r.month === null && children.some((c) => c.id === r.categoryId)).reduce((total, r) => total + r.limit, 0);
    return { kind: 'children', names: children.map((c) => c.name), sum: paise(sum) };
  }
  const parent = all.find((c) => c.id === category.parentId);
  return parent && rows.some((r) => r.categoryId === parent.id) ? { kind: 'parent', name: parent.name } : null;
}

/** Decision 0058: the first month a change to an every-month budget first set at `created` applies to (see changeStartsFrom). */
export function defaultStartsFrom(created: Date | null): MonthKey {
  return changeStartsFrom(created === null ? null : monthOf(created), currentMonth());
}

/** Decision 0058: the first month a change to this category's every-month budget would apply to. */
export async function defaultChangeStarts(categoryId: string): Promise<MonthKey> {
  const db = await getDb();
  const old = db
    .select()
    .from(budgets)
    .where(and(isNull(budgets.deletedAt), eq(budgets.categoryAccountId, categoryId), isNull(budgets.month)))
    .all()[0];
  return old && old.limitPaise !== null ? defaultStartsFrom(new Date(old.createdAt)) : currentMonth();
}

/**
 * BUD-1 (decisions 0055, 0058): before the every-month budget changes or
 * goes, each month before `startsFrom` that used it keeps it as its own
 * budget, so last month's review, its overspends and leftovers, what carries
 * took off, and this month's budget stay as they were. Runs from the month
 * the old budget was set (or the month before the first carry on the
 * category, if earlier).
 */
async function keepOldMonths(db: Awaited<ReturnType<typeof getDb>>, categoryId: string, limit: Paise | null, startsFrom?: MonthKey): Promise<void> {
  const rows = db.select().from(budgets).where(and(isNull(budgets.deletedAt), eq(budgets.categoryAccountId, categoryId))).all();
  const old = rows.find((r) => r.month === null);
  if (!old || old.limitPaise === null || old.limitPaise === limit) return;
  const carries = carryRowsAll(db).filter((r) => r.categoryAccountId === categoryId);
  const firstCarry = carries.reduce<MonthKey | null>((first, r) => (first === null || r.month < first ? r.month : first), null);
  let from = monthOf(new Date(old.createdAt));
  if (firstCarry !== null && addMonths(firstCarry, -1) < from) from = addMonths(firstCarry, -1);
  const overridden = new Set(rows.filter((r) => r.month !== null).map((r) => r.month!));
  const months = monthsToKeep(from, startsFrom ?? defaultStartsFrom(new Date(old.createdAt)), overridden);
  if (months.length === 0) return;
  const values = await Promise.all(
    months.map(async (m) => ({ id: await derivedId(`budget:${m}:${categoryId}`), month: m, categoryAccountId: categoryId, limitPaise: old.limitPaise, deletedAt: null, dirty: 1 })),
  );
  db.transaction((t) => {
    for (const v of values) {
      t.insert(budgets)
        .values({ ...v, createdAt: now() })
        .onConflictDoUpdate({ target: budgets.id, set: { ...v, rev: sql`${budgets.rev} + 1` } })
        .run();
    }
  });
}

/**
 * BUD-1: sets (or with null, removes) a budget. With no month it is the
 * default for every month; with a month it overrides the default for that
 * month only, and null resets the month to the default. Setting an amount
 * removes the budgets it would overlap: a parent's sub-category budgets, or
 * a sub-category's parent budget, in every month (see budgetConflict).
 * A changed every-month budget applies from `startsFrom` (decision 0058; by
 * default next month, see defaultStartsFrom); months before it keep the old one.
 */
export async function setBudget(month: MonthKey | null, categoryId: string, limit: Paise | null, startsFrom?: MonthKey): Promise<void> {
  const db = await getDb();
  if (month === null) await keepOldMonths(db, categoryId, limit, startsFrom);
  const id = await derivedId(`budget:${month ?? 'default'}:${categoryId}`);
  const values = { month, categoryAccountId: categoryId, limitPaise: limit, deletedAt: limit === null ? now() : null, dirty: 1 };
  const overlapping =
    limit === null
      ? []
      : (await spendingTree()).all.filter((c) => c.parentId === categoryId || c.children.some((child) => child.id === categoryId)).map((c) => c.id);
  db.transaction((t) => {
    t.insert(budgets)
      .values({ id, ...values, createdAt: now() })
      .onConflictDoUpdate({ target: budgets.id, set: { ...values, rev: sql`${budgets.rev} + 1` } })
      .run();
    if (overlapping.length > 0) {
      t.update(budgets)
        .set({ deletedAt: now(), dirty: 1, rev: sql`${budgets.rev} + 1` })
        .where(and(isNull(budgets.deletedAt), inArray(budgets.categoryAccountId, overlapping)))
        .run();
    }
  });
  notifyLedgerChange();
}

/**
 * Decision 0062: changes an every-month budget, from next month (decision
 * 0058) or, with `now`, from the month in progress too. Starting now also
 * replaces any amount this month had of its own, since the user asked for
 * the new amount this month.
 */
export async function setEveryMonthBudget(categoryId: string, limit: Paise | null, now: boolean): Promise<void> {
  if (!now) return setBudget(null, categoryId, limit);
  const month = currentMonth();
  await setBudget(null, categoryId, limit, month);
  const db = await getDb();
  const own = db
    .select()
    .from(budgets)
    .where(and(isNull(budgets.deletedAt), eq(budgets.categoryAccountId, categoryId), eq(budgets.month, month)))
    .all();
  if (own.length > 0) await setBudget(month, categoryId, null);
}

/** Decision 0062: one category on the every-month budgets page. */
export interface EveryMonthRow {
  category: CategoryNode;
  /** The top-level category it sits under, for a sub-category. */
  parent: CategoryNode | null;
  /** The every-month budget, or null. */
  amount: Paise | null;
  /** This month's own amount, when it differs from the every-month one. */
  thisMonth: Paise | null;
  /** Average spend a month over the last 3 full months, sub-categories included. */
  usual: Paise;
  /** The first month a change applies to unless the user picks "Now" (decision 0058). */
  changesFrom: MonthKey;
}

export interface EveryMonthBudgets {
  month: MonthKey;
  /** Top-level categories with a budget, each followed by its sub-categories with one. */
  budgeted: EveryMonthRow[];
  /** Categories with no budget to set one on: top-level ones, and sub-categories of a category budgeted through them. */
  unbudgeted: EveryMonthRow[];
  /** Every-month budgets added up, each part of a category counted once (BUD-1). */
  total: Paise;
  /** This month's budgets added up, own amounts in place of every-month ones, before carries. */
  thisMonthTotal: Paise;
  /** Categories with their own amount this month. */
  ownThisMonth: string[];
}

/** Decision 0062: every category's every-month budget, their total and what each usually spends. */
export async function everyMonthBudgets(): Promise<EveryMonthBudgets> {
  const db = await getDb();
  const month = currentMonth();
  const { tree, ids, parents } = await spendingTree();
  const rows = db.select().from(budgets).where(isNull(budgets.deletedAt)).all();
  const defaults = new Map(rows.filter((r) => r.month === null && r.limitPaise !== null && r.categoryAccountId !== null).map((r) => [r.categoryAccountId!, r]));
  const settings = budgetSettings(budgetRows(db), month);
  const totals = await Promise.all([1, 2, 3].map(async (n) => rollUp(await spendByCategory(addMonths(month, -n), ids), parents)));
  const row = (category: CategoryNode, parent: CategoryNode | null): EveryMonthRow => {
    const saved = defaults.get(category.id);
    const amount = saved ? paise(saved.limitPaise!) : null;
    const limit = settings.get(category.id)?.limit ?? null;
    return {
      category,
      parent,
      amount,
      thisMonth: limit !== amount ? limit : null,
      usual: averageSpend(totals.map((t) => t.get(category.id) ?? paise(0))),
      changesFrom: saved ? defaultStartsFrom(new Date(saved.createdAt)) : month,
    };
  };
  const budgeted: EveryMonthRow[] = [];
  const unbudgeted: EveryMonthRow[] = [];
  for (const top of tree) {
    const subs = top.children.map((c) => row(c, top));
    const own = row(top, null);
    if (own.amount !== null || own.thisMonth !== null) budgeted.push(own);
    else if (subs.some((s) => s.amount !== null || s.thisMonth !== null)) {
      budgeted.push(own, ...subs.filter((s) => s.amount !== null || s.thisMonth !== null));
      unbudgeted.push(...subs.filter((s) => s.amount === null && s.thisMonth === null && !s.category.system));
    } else if (!top.system) unbudgeted.push(own);
  }
  const sum = (limits: Map<string, Paise>) => paise([...countedBudgets(limits, parents).values()].reduce((total, v) => total + v, 0));
  const spendingOnly = <T,>(entries: [string, T][]) => entries.filter(([id]) => ids.has(id));
  const total = sum(new Map(spendingOnly([...defaults].map(([id, r]) => [id, paise(r.limitPaise!)]))));
  const now = new Map(spendingOnly([...settings].flatMap(([id, s]) => (s.limit === null ? [] : [[id, s.limit] as [string, Paise]]))));
  const ownThisMonth = budgeted.filter((r) => r.thisMonth !== null).map((r) => r.category.name);
  return { month, budgeted, unbudgeted, total, thisMonthTotal: sum(now), ownThisMonth };
}

/** First-run budgets: per top-level category, the average of the last 3 full months rounded up to 500 of the home currency. */
export async function suggestBudgets(month: MonthKey): Promise<Map<string, Paise>> {
  const { tree, ids, parents } = await spendingTree();
  const months = [1, 2, 3].map((n) => addMonths(month, -n));
  const totals = await Promise.all(months.map(async (m) => rollUp(await spendByCategory(m, ids), parents)));
  const step = suggestionStep(homeCurrency());
  const result = new Map<string, Paise>();
  for (const category of tree) {
    if (category.system) continue;
    const suggestion = suggestBudget(totals.map((t) => t.get(category.id) ?? paise(0)), step);
    if (suggestion !== null) result.set(category.id, suggestion);
  }
  return result;
}

export interface CategoryBreakdown extends SpendBreakdown {
  /** Average over the 3 months before, for comparison (BUD-3). */
  previousAverage: Paise;
  /** The month and the 5 before it (3 for the month review), oldest first. */
  history: { month: MonthKey; total: Paise }[];
  /** BUD-3 (decision 0038): the month's entries in this budget, newest first. */
  entries: BudgetEntry[];
  /** Spending added up day by day through today (or the whole month once it's over); index 0 is the 1st. */
  running: Paise[];
  /** This month only: spent last month by the same day of the month. */
  lastMonthByNow: Paise | null;
  /** This month only: recurring payments in this budget still due before the month ends. */
  stillDue: { id: string; name: string; due: DateKey; amount: Paise; currency: CurrencyCode }[];
}

/** One entry on a budget page (decision 0038), at the amount it counts against the budget. */
export interface BudgetEntry {
  /** Unique per entry and category, as an entry can count in two sub-categories. */
  key: string;
  transactionId: string;
  occurredAt: string;
  /** In the home currency; positive for spending (or, on an income category, money in). */
  amount: Paise;
  /** The payee as the bank wrote it, or null when none was read. */
  payee: string | null;
  /** The shop, with every spelling of its name grouped (BUD-3). */
  place: Place;
  categoryId: string;
  /** The user's own account the money moved in, when one did. */
  account: { id: string; name: string } | null;
  note: string | null;
}

/** How many months the budget page's history shows, this one included. */
const HISTORY_MONTHS = 6;

/**
 * BUD-3: where a category's (or with null, all) spending went in a month, and
 * the entries behind it. An income category works too, with what came in
 * counted as positive. Payee spellings of one shop count as one place
 * (decision 0038), here and in the month review.
 */
export async function categoryBreakdown(month: MonthKey, categoryId: string | null, options: { page?: boolean } = {}): Promise<CategoryBreakdown> {
  // The month review needs only the totals and places; the budget page also wants accounts, 6 months and payments due.
  const page = options.page ?? false;
  const db = await getDb();
  const { ids } = await spendingTree();
  const all = flatten(await listCategories());
  const income = categoryId !== null && all.find((c) => c.id === categoryId)?.flow === 'income';
  const inTree = new Set(
    categoryId === null ? ids : all.filter((c) => c.id === categoryId || c.parentId === categoryId).map((c) => c.id),
  );
  const itemsFor = async (m: MonthKey) => {
    const { start, end } = monthBounds(m);
    const rows = db
      .select({
        transactionId: transactions.id,
        categoryId: postings.accountId,
        counterparty: transactions.counterparty,
        occurredAt: transactions.occurredAt,
        note: transactions.note,
        amount: postings.amountPaise,
        currency: postings.currency,
      })
      .from(postings)
      .innerJoin(transactions, eq(transactions.id, postings.transactionId))
      .where(and(isNull(transactions.deletedAt), gte(transactions.occurredAt, start), lt(transactions.occurredAt, end)))
      .all()
      .filter((row) => inTree.has(row.categoryId));
    // In the home currency at each entry's day (decision 0017); unknown rates are left out.
    const converter = await homeConverter(rows);
    return rows.flatMap(({ currency, ...row }) => {
      const amount = converter.toHome(row.amount, currency, row.occurredAt);
      // Income categories are credited, so their postings are negative.
      return amount === null ? [] : [{ ...row, amount: paise(income ? -amount : amount) }];
    });
  };
  const items = await itemsFor(month);
  const placeOf = groupPlaces(items.map((i) => i.counterparty));
  // Every payee, so the screen can list all of them on request (BUD-3).
  const result = breakdown(
    items.map((i) => ({ ...i, counterparty: i.counterparty === null ? null : placeOf(i.counterparty).name })),
    { top: Number.POSITIVE_INFINITY },
  );
  const before = (page ? HISTORY_MONTHS : 4) - 1;
  const earlier = await Promise.all(
    Array.from({ length: before }, (_, i) => addMonths(month, i - before)).map(async (m) => ({ month: m, items: await itemsFor(m) })),
  );
  const history = earlier.map((h) => ({ month: h.month, total: breakdown(h.items).total }));
  const lastThree = history.slice(-3);
  const previousAverage = paise(Math.round(lastThree.reduce((sum, h) => sum + h.total, 0) / lastThree.length));

  const current = month === currentMonth();
  const today = new Date();
  const lastMonth = earlier.at(-1)!;
  const lastMonthByNow = current ? spentThrough(lastMonth.items, lastMonth.month, today.getDate()) : null;
  const running = runningTotals(items, month, current ? today.getDate() : undefined);

  // The account each entry's money moved in, from the same month's ledger rows.
  const { start, end } = monthBounds(month);
  const accountOf = new Map(
    (page ? await listTransactions({ from: start, to: end }) : [])
      .filter((row) => row.legs[0])
      .map((row) => [row.tx.id, { id: row.legs[0]!.accountId, name: row.legs[0]!.accountName }]),
  );
  const entries: BudgetEntry[] = items
    .map((i) => ({
      key: `${i.transactionId}:${i.categoryId}`,
      transactionId: i.transactionId,
      occurredAt: i.occurredAt,
      amount: i.amount,
      payee: i.counterparty ? cleanCounterparty(i.counterparty) : null,
      place: placeOf(i.counterparty),
      categoryId: i.categoryId,
      account: accountOf.get(i.transactionId) ?? null,
      note: i.note?.trim() || null,
    }))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  const monthEnd = dateKey(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  const home = homeCurrency();
  const stillDue: CategoryBreakdown['stillDue'] =
    current && page
      ? (await listRecurring())
          .filter((r) => r.status === 'active' && r.categoryId !== null && inTree.has(r.categoryId) && r.nextDue >= dateKey(today) && r.nextDue <= monthEnd)
          .map((r) => ({ id: r.id, name: r.name, due: r.nextDue, amount: r.amount, currency: r.currency ?? home }))
          .sort((a, b) => a.due.localeCompare(b.due))
      : [];

  return {
    ...result,
    previousAverage,
    history: [...history, { month, total: result.total }],
    entries,
    running,
    lastMonthByNow,
    stillDue,
  };
}

/** One spending entry for the month review's suggestions and habits (decision 0044). */
export interface ReviewItem {
  transactionId: string;
  /** The leaf category its posting is on. */
  categoryId: string;
  occurredAt: string;
  /** In the home currency; negative for a refund. */
  amount: Paise;
  /** The shop, spellings grouped (decision 0038). */
  place: string;
}

/** Every spending posting in `month`, in the home currency, for the month review (decision 0044). */
export async function reviewItems(month: MonthKey): Promise<ReviewItem[]> {
  const db = await getDb();
  const { ids } = await spendingTree();
  const { start, end } = monthBounds(month);
  const rows = db
    .select({
      transactionId: transactions.id,
      categoryId: postings.accountId,
      counterparty: transactions.counterparty,
      occurredAt: transactions.occurredAt,
      amount: postings.amountPaise,
      currency: postings.currency,
    })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(isNull(transactions.deletedAt), gte(transactions.occurredAt, start), lt(transactions.occurredAt, end)))
    .all()
    .filter((row) => ids.has(row.categoryId));
  const converter = await homeConverter(rows);
  const placeOf = groupPlaces(rows.map((r) => r.counterparty));
  return rows.flatMap(({ currency, counterparty, ...row }) => {
    const amount = converter.toHome(row.amount, currency, row.occurredAt);
    return amount === null ? [] : [{ ...row, amount: paise(amount), place: counterparty === null ? '' : placeOf(counterparty).name }];
  });
}

/** Money in per top-level income category in a month, sub-categories included, largest first. */
export async function incomeByCategory(month: MonthKey): Promise<{ category: CategoryNode; amount: Paise }[]> {
  const tree = (await listCategories()).filter((c) => c.flow === 'income');
  const all = flatten(tree);
  const totals = rollUp(await spendByCategory(month, new Set(all.map((c) => c.id))), new Map(all.map((c) => [c.id, c.parentId])));
  return tree
    .map((category) => ({ category, amount: paise(-(totals.get(category.id) ?? 0)) }))
    .filter((line) => line.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
}

/**
 * BUD-2: a notification the first time in a month a budget goes on pace to
 * overspend, and again when it goes over. Runs after captures.
 */
export async function checkPaceAlerts(): Promise<void> {
  const month = currentMonth();
  const overview = await monthOverview(month);
  for (const line of [overview.overall, ...overview.lines]) {
    if (!line.pace || line.pace.status === 'ok' || line.limit === null) continue;
    const key = `budget.alert.${month}.${line.category?.id ?? 'overall'}.${line.pace.status}`;
    if (await kvGet(key)) continue;
    await kvSet(key, '1');
    const name = line.category?.name ?? 'Your total budget';
    await notify({
      channel: 'budgets',
      title: line.pace.status === 'over' ? `${name} is over budget` : `${name} is on pace to overspend`,
      body:
        line.pace.status === 'over'
          ? `Spent ${rupees(line.spent)} of ${rupees(line.limit)} this month.`
          : `Spent ${rupees(line.spent)} of ${rupees(line.limit)}; at this rate the month ends near ${rupees(line.pace.projected)}.`,
      data: { url: line.category ? `/budget/${line.category.id}` : '/budget/overall' },
    });
  }
}


const coversKey = (month: MonthKey) => `review.covers.${month}`;

async function readCovers(month: MonthKey): Promise<CoverRecord[]> {
  try {
    return JSON.parse((await kvGet(coversKey(month))) ?? '[]') as CoverRecord[];
  } catch {
    return [];
  }
}

/**
 * BUD-6 (decision 0043): a cover chosen in the month review. Covers as
 * coverOverspend does, and remembers each budget from before the cover, so
 * settleReviewChoices can work it out again when the month changes. Covering
 * the same sub-category again keeps the budgets from before the first cover.
 * `cut` says the user chose less than the most it could cover (decision 0056).
 */
export async function coverFromReview(option: CoverOption, cut = false): Promise<void> {
  const records = await readCovers(option.month);
  const earlier = records.find((r) => r.categoryId === option.category.id);
  const from = [...(earlier?.from ?? [])];
  for (const f of option.from) if (!from.some((e) => e.categoryId === f.category.id)) from.push({ categoryId: f.category.id, base: f.base });
  // Decision 0056: a cover the user cut short remembers the total chosen, so settling never grows it past that.
  const cap = cut ? paise(option.base - (earlier?.base ?? option.base) + option.total) : undefined;
  const record: CoverRecord = { categoryId: option.category.id, base: earlier?.base ?? option.base, from, ...(cap !== undefined ? { cap } : {}) };
  await kvSet(coversKey(option.month), JSON.stringify([...records.filter((r) => r !== earlier), record]));
  await coverOverspend(option);
}

/** Works the remembered covers out again; true when a budget changed. */
async function settleCovers(month: MonthKey, notes: Record<string, string>): Promise<boolean> {
  const records = await readCovers(month);
  if (records.length === 0) return false;
  const overview = await monthOverview(month);
  const unit = 10 ** currencyInfo(homeCurrency()).decimals;
  const lineOf = (id: string) => overview.lines.find((l) => l.category?.id === id);
  const asCover = (l: BudgetLine | undefined): CoverLine | null =>
    l && l.limit !== null && l.setting.limit !== null ? { spent: l.spent, limit: l.limit, setting: l.setting.limit } : null;
  const kept: CoverRecord[] = [];
  let changed = false;
  for (const record of records) {
    const targetLine = lineOf(record.categoryId);
    const target = asCover(targetLine);
    if (!target) continue;
    const siblings = new Map<string, CoverLine>();
    for (const f of record.from) {
      const line = asCover(lineOf(f.categoryId));
      if (line) siblings.set(f.categoryId, line);
    }
    const plan = resettleCover(record, target, siblings, unit);
    const total = plan.reduce((sum, p) => sum + p.amount, 0);
    const gaveBefore = target.setting - record.base;
    const same = record.from.every((f) => {
      const s = siblings.get(f.categoryId);
      return !s || f.base - s.setting === (plan.find((p) => p.categoryId === f.categoryId)?.amount ?? 0);
    });
    if (total > 0) kept.push(record);
    if (same && total === gaveBefore) continue;
    await setBudget(month, record.categoryId, paise(record.base + total));
    for (const f of record.from) {
      if (!siblings.has(f.categoryId)) continue;
      await setBudget(month, f.categoryId, paise(f.base - (plan.find((p) => p.categoryId === f.categoryId)?.amount ?? 0)));
    }
    const names = record.from.map((f) => lineOf(f.categoryId)?.category?.name).filter(Boolean).join(', ');
    notes[record.categoryId] =
      total === 0
        ? `${targetLine!.category!.name} no longer needs covering from ${names}, so their budgets are back`
        : `${targetLine!.category!.name} cover from ${names}: ${rupees(paise(gaveBefore))} → ${rupees(paise(total))}`;
    changed = true;
  }
  await kvSet(coversKey(month), JSON.stringify(kept));
  return changed;
}

/** Works answered carries out again from the month's numbers now; true when one changed. */
async function settleCarries(from: MonthKey, notes: Record<string, string>): Promise<boolean> {
  const into = addMonths(from, 1);
  const db = await getDb();
  const answers = [...carryAnswers(carryRowsAll(db), into).values()].filter((r) => r.amountPaise !== 0 && r.stoppedFrom === null);
  if (answers.length === 0) return false;
  const overview = await monthOverview(from);
  const questions = new Map((await carryChoices(from, { from: overview })).map((c) => [c.category.id, c.amount]));
  const nameOf = (id: string) => overview.lines.find((l) => l.category?.id === id)?.category?.name ?? 'A category';
  const bump = { dirty: 1, rev: sql`${budgetCarries.rev} + 1` };
  let changed = false;
  for (const row of answers) {
    const result = resettleCarry(paise(row.amountPaise), questions.get(row.categoryAccountId) ?? null);
    if (result === 'keep') continue;
    const name = nameOf(row.categoryAccountId);
    const was = rupees(paise(Math.abs(row.amountPaise)));
    if (result === 'reopen') {
      db.update(budgetCarries).set({ deletedAt: now(), ...bump }).where(eq(budgetCarries.id, row.id)).run();
      notes[row.categoryAccountId] = `${name}: the ${was} ${row.amountPaise > 0 ? 'carried' : 'taken off'} no longer fits, so it's asked again`;
    } else {
      db.update(budgetCarries).set({ amountPaise: result.amount, ...bump }).where(eq(budgetCarries.id, row.id)).run();
      notes[row.categoryAccountId] = `${name} ${row.amountPaise > 0 ? 'carried' : 'taken off'}: ${was} → ${rupees(paise(Math.abs(result.amount)))}`;
    }
    changed = true;
  }
  return changed;
}

let settling: Promise<void> | null = null;

/**
 * BUD-5, BUD-6 (decision 0043): carries and review covers are rules, not
 * fixed amounts. While a month's questions are open (its last hours when the
 * review opens early, then the whole next month), each answered carry and
 * each cover chosen in its review is worked out again from the month's
 * numbers, and what moved is noted for the Budgets tab. Runs after a sync,
 * so every phone settles on the same entries.
 */
export function settleReviewChoices(): Promise<void> {
  settling ??= (async () => {
    try {
      const month = currentMonth();
      const months = [addMonths(month, -1)];
      if (reviewWindowOpen(month, new Date(), reviewEarly())) months.push(month);
      let changed = false;
      for (const from of months) {
        const notes: Record<string, string> = {};
        // Covers first: they change the leftovers the carries follow.
        if (await settleCovers(from, notes)) changed = true;
        if (await settleCarries(from, notes)) changed = true;
        if (Object.keys(notes).length > 0) await addChangeNotes(from, notes);
      }
      if (changed) notifyLedgerChange();
    } finally {
      settling = null;
    }
  })();
  return settling;
}
