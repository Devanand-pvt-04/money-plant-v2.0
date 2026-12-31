import { useSyncExternalStore } from 'react';
import { and, eq, gt, gte, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import {
  CHECKUP_AIMS,
  addDays,
  addMonths,
  dateKey,
  defaultEmergencyMonths,
  isEssential,
  monthBounds,
  moneyCheckup,
  paise,
  type Checkup,
  type CheckupFacts,
  type DateKey,
  type MonthKey,
  type MonthReviewFacts,
  type StepKey,
} from '@money-plant/core';
import { accounts, postings, transactions } from '@money-plant/db-schema';
import { currentMonth, countedCategories, expenseByCategory, incomeThisMonth, monthOverview, type MonthOverview } from './budgets';
import { cardCycle } from './cards';
import { flatten, listCategories, systemIds, type CategoryNode } from './categories';
import { getDb } from './db';
import { listDeposits } from './deposits';
import { openDisputeEntryIds } from './disputes';
import { ledgerGeneration, notifyLedgerChange } from './events';
import { listGoals, saveGoal, type GoalView } from './goals';
import { homeCurrency } from './home-currency';
import { homeConverter } from './home-money';
import { kvGet, kvSet } from './kv';
import { loadLeaks } from './leaks';
import { countPending, listAccountBalances, type AccountBalance } from './ledger';
import { listPeople } from './people';
import { PAYS_INTO_TYPES, recurringOverview } from './recurring';
import { loadSafeToSpend } from './safe-to-spend';
import { safeSettings } from './safe-settings';
import { supabase } from './supabase';

/**
 * NW-8 (decisions 0064, 0065): the money check-up ladder, gathered from the
 * ledger. The steps themselves are in packages/core (checkup.ts). The user's
 * choices (essentials, months, accounts, the emergency goal) and each month's
 * ready money ride in the user's metadata under `checkup`, so every device has
 * them.
 */

// ---------------------------------------------------------------------------
// Settings in the user's metadata

export interface CheckupSettings {
  /** Safety net months; null is the default (6, or 9 with an irregular income). */
  months: number | null;
  /** Categories ticked in or out of the essentials, by id. */
  essentials: { in: string[]; out: string[] };
  /** Accounts counted as ready money; null is bank, cash, wallets, FDs and RDs. */
  accounts: string[] | null;
  /** The goal made from "Make it a goal". */
  goalId: string | null;
  /** Ready money and the step at each month's review, by "YYYY-MM-01"; the last 12 kept. */
  history: Record<string, { ready: number; step: StepKey | null }>;
}

const KEY = 'checkup';
const DEFAULTS: CheckupSettings = { months: null, essentials: { in: [], out: [] }, accounts: null, goalId: null, history: {} };
let current: CheckupSettings = DEFAULTS;
const listeners = new Set<() => void>();
const STEPS = new Set<string>(['bills', 'safety', 'debt', 'spending', 'growing']);

export function checkupSettings(): CheckupSettings {
  return current;
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500) : []);

export function applyCheckupSettings(metadata: unknown): void {
  const raw = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[KEY] : undefined;
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const history: CheckupSettings['history'] = {};
  if (v.history && typeof v.history === 'object') {
    for (const [month, entry] of Object.entries(v.history as Record<string, unknown>)) {
      const e = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      if (!/^\d{4}-\d{2}-01$/.test(month) || typeof e.ready !== 'number' || !Number.isInteger(e.ready)) continue;
      history[month] = { ready: e.ready, step: typeof e.step === 'string' && STEPS.has(e.step) ? (e.step as StepKey) : null };
    }
  }
  const essentials = v.essentials && typeof v.essentials === 'object' ? (v.essentials as Record<string, unknown>) : {};
  const next: CheckupSettings = {
    months: typeof v.months === 'number' && [3, 6, 9, 12].includes(v.months) ? v.months : null,
    essentials: { in: ids(essentials.in), out: ids(essentials.out) },
    accounts: Array.isArray(v.accounts) ? ids(v.accounts) : null,
    goalId: typeof v.goalId === 'string' ? v.goalId : null,
    history,
  };
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  for (const listener of listeners) listener();
  notifyLedgerChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCheckupSettings(): CheckupSettings {
  return useSyncExternalStore(subscribe, checkupSettings, checkupSettings);
}

/** Needs the network: the metadata lives on the server. The first check-up's answers (decision 0064) are dropped here. */
export async function setCheckupSettings(change: Partial<CheckupSettings>): Promise<void> {
  const next = { ...current, ...change };
  const { error } = await supabase.auth.updateUser({ data: { [KEY]: next } });
  if (error) throw error;
  applyCheckupSettings({ [KEY]: next });
}

// ---------------------------------------------------------------------------
// Gathering the facts

/** Money you can reach in days: bank, cash, wallets and deposits (funds and shares left out). */
export const READY_TYPES = new Set(['bank', 'cash', 'wallet', 'fd', 'rd']);
/** Full months the essentials average over. */
const ESSENTIAL_MONTHS = 6;
/** Full months the budget and loan checks look back over. */
const RECENT_MONTHS = 3;
/** Days without an entry before a bank or card account counts as quiet. */
const QUIET_DAYS = 30;

const sum = (values: readonly number[]) => values.reduce((s, v) => s + v, 0);

/** Whether an account counts as ready money by default. */
export const isReadyByDefault = (b: AccountBalance): boolean => READY_TYPES.has(b.account.type) && !b.liability && b.inNetWorth;

export interface MonthTotals {
  month: MonthKey;
  /** Own totals per expense category. */
  byCategory: Map<string, number>;
  spent: number;
  income: number;
  invested: number;
}

async function monthTotals(months: readonly MonthKey[], tree: readonly CategoryNode[]): Promise<MonthTotals[]> {
  const all = flatten(tree);
  const { spending } = countedCategories(all);
  const investments = new Set(all.filter((c) => (c.key ?? '').split('.')[0] === 'investments').map((c) => c.id));
  const disputed = await openDisputeEntryIds().catch(() => new Set<string>());
  return Promise.all(
    months.map(async (month) => {
      const [byCategory, income] = await Promise.all([expenseByCategory(month, disputed), incomeThisMonth(month)]);
      let spent = 0;
      let invested = 0;
      for (const [id, amount] of byCategory) {
        if (spending.has(id)) spent += amount;
        if (investments.has(id)) invested += amount;
      }
      return { month, byCategory: new Map(byCategory), spent, income, invested };
    }),
  );
}

export interface EssentialLine {
  id: string;
  name: string;
  /** A month on average. */
  amount: number;
}

/** Each essential category's average over the months with spending, and yearly costs ÷ 12. */
function essentialLines(totals: readonly MonthTotals[], tree: readonly CategoryNode[], settings: CheckupSettings, yearly: number): { lines: EssentialLine[]; monthly: number | null } {
  const full = totals.filter((t) => t.spent > 0);
  if (full.length === 0) return { lines: [], monthly: null };
  const lines: EssentialLine[] = [];
  const byId = new Map(flatten(tree).map((c) => [c.id, c]));
  for (const root of tree) {
    if (root.flow !== 'expense') continue;
    // A line per top-level category, holding its essential sub-categories.
    const members = [root, ...root.children].filter((c) => isEssential(c, c.parentId ? (byId.get(c.parentId) ?? null) : null, settings.essentials));
    if (members.length === 0) continue;
    const total = sum(full.map((t) => sum(members.map((c) => t.byCategory.get(c.id) ?? 0))));
    const amount = Math.round(total / full.length);
    if (amount > 0) lines.push({ id: root.id, name: members.length === 1 ? members[0]!.name : root.name, amount });
  }
  lines.sort((a, b) => b.amount - a.amount);
  const monthly = sum(lines.map((l) => l.amount)) + yearly;
  return { lines, monthly: monthly > 0 ? monthly : null };
}

/** The cards' interest and fees in the last 90 days, by card id. */
async function cardCharges(cardIds: readonly string[], tree: readonly CategoryNode[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (cardIds.length === 0) return result;
  const feeIds = flatten(tree)
    .filter((c) => c.key === 'fees' || (c.key ?? '').startsWith('loans.card_charges') || (c.key ?? '').startsWith('fees.'))
    .map((c) => c.id);
  if (feeIds.length === 0) return result;
  const db = await getDb();
  const since = new Date(Date.now() - CHECKUP_AIMS.chargeDays * 86_400_000).toISOString();
  const feeTx = db
    .select({ id: postings.transactionId })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, feeIds), gt(postings.amountPaise, 0), isNull(transactions.deletedAt), gte(transactions.occurredAt, since)))
    .all()
    .map((r) => r.id);
  if (feeTx.length === 0) return result;
  const rows = db
    .select({ accountId: postings.accountId, amount: postings.amountPaise })
    .from(postings)
    .where(and(inArray(postings.transactionId, [...new Set(feeTx)]), inArray(postings.accountId, [...cardIds]), lt(postings.amountPaise, 0)))
    .all();
  for (const r of rows) result.set(r.accountId, (result.get(r.accountId) ?? 0) - r.amount);
  return result;
}

/** Money paid into each loan over the months, in the home currency, a month on average. */
async function loanPayments(loanIds: readonly string[], months: readonly MonthKey[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (months.length === 0 || loanIds.length === 0) return result;
  const db = await getDb();
  const sorted = [...months].sort();
  const start = monthBounds(sorted[0]!).start;
  const end = monthBounds(sorted[sorted.length - 1]!).end;
  const rows = db
    .select({ accountId: postings.accountId, amount: postings.amountPaise, currency: postings.currency, occurredAt: transactions.occurredAt })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, [...loanIds]), gt(postings.amountPaise, 0), isNull(transactions.deletedAt), gte(transactions.occurredAt, start), lt(transactions.occurredAt, end), notInArray(transactions.kind, ['adjustment'])))
    .all();
  const converter = await homeConverter(rows);
  for (const r of rows) result.set(r.accountId, (result.get(r.accountId) ?? 0) + (converter.toHome(r.amount, r.currency, r.occurredAt) ?? 0));
  for (const [id, total] of result) result.set(id, Math.round(total / months.length));
  return result;
}

/** The newest entry's day on each account, for quiet accounts and when a friend last moved money. */
async function lastEntryDays(accountIds: readonly string[]): Promise<Map<string, DateKey>> {
  if (accountIds.length === 0) return new Map();
  const db = await getDb();
  const rows = db
    .select({ accountId: postings.accountId, at: sql<string>`max(${transactions.occurredAt})` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, [...accountIds]), isNull(transactions.deletedAt)))
    .groupBy(postings.accountId)
    .all();
  return new Map(rows.filter((r) => r.at).map((r) => [r.accountId, dateKey(new Date(r.at))]));
}

/** Converts a card's limit at the rate its balance was converted at; null when no rate is known. */
function homeLimit(b: AccountBalance): number | null {
  const limit = b.account.creditLimitPaise;
  if (limit === null || limit <= 0 || b.homeValue === null) return null;
  if (b.account.currency === homeCurrency()) return limit;
  return b.value !== 0 ? Math.round(limit * Math.abs(b.homeValue / b.value)) : null;
}

export interface CheckupView {
  checkup: Checkup;
  facts: CheckupFacts;
  /** The safety net's workings. */
  essentials: EssentialLine[];
  yearlyCosts: number;
  counted: AccountBalance[];
  /** Every account that could be counted as ready money, for the picker. */
  readyChoices: AccountBalance[];
  months: number;
  irregular: boolean;
  goal: GoalView | null;
  /** The spending tree, for the essentials picker. */
  categories: CategoryNode[];
  /** Spending-month totals, newest first. */
  recent: MonthTotals[];
}

/** The last check-up worked out, shared by the Money tab line, the page and its workings until the ledger or settings change. */
let cached: { key: string; view: Promise<CheckupView> } | null = null;

/** The check-up as it stands, from the full months before `month` (default this month). */
export function loadCheckup(month: MonthKey = currentMonth(), settings: CheckupSettings = checkupSettings()): Promise<CheckupView> {
  const key = `${ledgerGeneration()}:${month}:${dateKey(new Date())}:${JSON.stringify(settings)}`;
  if (cached?.key !== key) {
    const view = workOut(month, settings);
    cached = { key, view };
    view.catch(() => {
      if (cached?.view === view) cached = null;
    });
  }
  return cached.view;
}

async function workOut(month: MonthKey, settings: CheckupSettings): Promise<CheckupView> {
  const today = dateKey(new Date());
  const sixMonths = Array.from({ length: ESSENTIAL_MONTHS }, (_, i) => addMonths(month, -(i + 1)));
  const [balances, tree, safe, goals, pending] = await Promise.all([listAccountBalances(), listCategories(), loadSafeToSpend(), listGoals().catch(() => [] as GoalView[]), countPending()]);
  const totals = await monthTotals(sixMonths, tree);
  const withSpend = totals.filter((t) => t.spent > 0);
  const fullMonthly = withSpend.length > 0 ? Math.round(sum(withSpend.map((t) => t.spent)) / withSpend.length) : null;

  // Step 2: the safety net.
  const irregular = safeSettings().irregular || safe.income.from === 'month-end';
  const months = settings.months ?? defaultEmergencyMonths(irregular);
  const yearlyCosts = Math.round(sum(goals.filter((g) => g.input.kind === 'yearly' && !g.input.paused).map((g) => g.input.target)) / 12);
  const { lines, monthly: essentialMonthly } = essentialLines(totals, tree, settings, yearlyCosts);
  const chosen = settings.accounts ? new Set(settings.accounts) : null;
  const readyChoices = balances.filter((b) => !b.liability && b.inNetWorth && b.account.type !== 'mutual_fund' && b.account.type !== 'stock');
  const counted = balances.filter((b) => (chosen ? chosen.has(b.account.id) : isReadyByDefault(b)) && !b.liability && b.homeValue !== null);
  const countedIds = new Set(counted.map((b) => b.account.id));
  const goal = goals.find((g) => g.goal.id === settings.goalId) ?? null;
  // Money set aside for other goals is spoken for: unlinked set-asides, and goals linked to a counted account.
  const otherAsides = sum(goals.filter((g) => g !== goal && (!g.input.linked || (g.goal.accountId !== null && countedIds.has(g.goal.accountId)))).map((g) => g.input.progress));
  const monthEnd = safe.input.monthEnd;
  const dueThisMonth = sum(safe.input.items.filter((i) => i.date < monthEnd).map((i) => i.amount));
  const kept = totals.filter((t) => t.income > 0);
  const keptMonthly = kept.length > 0 ? Math.round(sum(kept.map((t) => t.income - t.spent)) / kept.length) : null;
  const goalMonthly = goal && goal.status.monthly > 0 ? goal.status.monthly : null;
  const saveMonthly = goalMonthly ?? (keptMonthly !== null && keptMonthly > 0 ? keptMonthly : null);

  // Step 3: debt.
  const cards = balances.filter((b) => b.account.type === 'credit_card');
  const loans = balances.filter((b) => b.account.type === 'loan');
  const recentMonths = sixMonths.slice(0, RECENT_MONTHS);
  const [charges, payments, cycles, people] = await Promise.all([
    cardCharges(cards.map((c) => c.account.id), tree),
    loanPayments(loans.map((l) => l.account.id), recentMonths),
    Promise.all(cards.map((c) => cardCycle(c.account.id, today).catch(() => null))),
    listPeople().catch(() => []),
  ]);
  const lastWithPeople = await lastEntryDays(people.filter((p) => p.balance > 0).map((p) => p.account.id));
  const recentIncome = totals.slice(0, RECENT_MONTHS).filter((t) => t.income > 0);
  const monthlyIncome = recentIncome.length > 0 ? Math.round(sum(recentIncome.map((t) => t.income)) / recentIncome.length) : null;

  // Step 4: budgets this month and the last three, and Worth a look.
  const overviews: MonthOverview[] = await Promise.all([month, ...recentMonths].map((m) => monthOverview(m)));
  const [now, ...before] = overviews;
  const budgeted = now!.lines.filter((l) => l.category && l.limit !== null && !l.inParentBudget);
  const leaks = await loadLeaks().catch(() => ({ leaks: [] }));
  const still = leaks.leaks.filter((l) => l.kind === 'still_paying');
  const quarterFees = leaks.leaks.filter((l) => l.kind === 'fees');

  // Step 5: growing.
  const overview = await recurringOverview().catch(() => ({ upcoming: [] }));
  const investIds = new Set(balances.filter((b) => (PAYS_INTO_TYPES as readonly string[]).includes(b.account.type)).map((b) => b.account.id));
  const missed = overview.upcoming.filter((u) => u.overdue && u.days < -3 && u.item.accountId !== null && investIds.has(u.item.accountId));
  const fds = (await listDeposits().catch(() => [])).filter((d) => d.kind === 'fd').sort((a, b) => b.startDate.localeCompare(a.startDate));

  // Trust.
  const system = await systemIds();
  const uncategorised = [...system].find(([, key]) => key === 'uncategorised_expense')?.[0];
  const trustMonths = totals.slice(0, RECENT_MONTHS);
  const trustSpent = sum(trustMonths.map((t) => t.spent));
  const unfiled = uncategorised ? sum(trustMonths.map((t) => t.byCategory.get(uncategorised) ?? 0)) : 0;
  const watched = balances.filter((b) => b.account.type === 'bank' || b.account.type === 'credit_card');
  const lastOnAccounts = await lastEntryDays(watched.map((b) => b.account.id));
  const quietSince = addDays(today, -QUIET_DAYS);

  const ready = sum(counted.map((b) => b.homeValue ?? 0));
  const facts: CheckupFacts = {
    bills:
      safe.accounts.length > 0
        ? { money: safe.input.start, items: safe.input.items.filter((i) => i.date <= addDays(today, CHECKUP_AIMS.billDays)).map((i) => ({ date: i.date, amount: i.amount, title: i.title })) }
        : null,
    safety: { essentialMonthly, fullMonthly, months, counted: ready, dueThisMonth, otherAsides, monthly: saveMonthly, today },
    debt: {
      cards: cards.flatMap((c, i) => {
        const limit = homeLimit(c);
        if (limit === null) return [];
        const bill = cycles[i]?.bill ?? null;
        return [
          {
            id: c.account.id,
            name: c.account.name,
            owed: Math.max(0, -(c.homeValue ?? 0)),
            limit,
            nextStatement: cycles[i]?.nextStatement ?? null,
            overdue: bill !== null && !bill.status.cleared && bill.status.daysLeft !== null && bill.status.daysLeft < 0,
            charges: charges.get(c.account.id) ?? 0,
          },
        ];
      }),
      loans: loans.filter((l) => (l.homeValue ?? 0) < 0).map((l) => ({ id: l.account.id, name: l.account.name, owed: -(l.homeValue ?? 0), monthly: payments.get(l.account.id) ?? 0 })),
      monthlyIncome,
      owedToYou: people
        .filter((p) => p.balance > 0 && lastWithPeople.has(p.account.id))
        .map((p) => ({ personId: p.account.id, name: p.account.name, amount: p.balance, since: lastWithPeople.get(p.account.id)! })),
      today,
    },
    spending: {
      budgets: budgeted.map((l) => ({
        categoryId: l.category!.id,
        name: l.category!.name,
        limit: l.limit!,
        months: before.map((o) => {
          const line = o.lines.find((x) => x.category?.id === l.category!.id);
          return { spent: line?.spent ?? 0, limit: line && !line.inParentBudget ? line.limit : null };
        }),
      })),
      subscriptions: { count: still.length, yearly: sum(still.map((l) => (l.kind === 'still_paying' ? l.yearly : 0))) },
      priceRises: leaks.leaks.filter((l) => l.kind === 'price_up').length,
      charges: sum(quarterFees.map((l) => (l.kind === 'fees' ? l.total : 0))),
    },
    growing: {
      months: totals.map((t) => ({ month: t.month, income: t.income, spent: t.spent, invested: t.invested })),
      goalsBehind: goals.filter((g) => !g.input.paused && g.status.behind > 0).map((g) => ({ id: g.goal.id, name: g.goal.name, behind: g.status.behind, monthly: g.status.monthly })),
      missed: missed.map((u) => ({ id: u.item.id, name: u.item.name, due: addDays(today, u.days) })),
      aboveNet: 0,
      buffer: fullMonthly ?? 0,
      depositRateBp: fds[0]?.rateBp ?? null,
    },
    trust: {
      filedShare: trustSpent > 0 ? Math.max(0, Math.min(1, 1 - unfiled / trustSpent)) : null,
      pending,
      quiet: watched.filter((b) => (lastOnAccounts.get(b.account.id) ?? '0000') < quietSince).map((b) => b.account.name),
    },
  };
  // Money above the safety net, once it is met, may be idle.
  const first = moneyCheckup(facts);
  if (first.safety?.done) facts.growing.aboveNet = first.safety.ready - first.safety.target;
  const checkup = first.safety?.done ? moneyCheckup(facts) : first;

  return { checkup, facts, essentials: lines, yearlyCosts, counted, readyChoices, months, irregular, goal, categories: tree.filter((c) => c.flow === 'expense'), recent: totals };
}

// ---------------------------------------------------------------------------
// Moves that do something

/** "Make it a goal": an Emergency fund goal for the gap, by the month a monthly amount closes it. */
export async function makeEmergencyGoal(gap: number, by: DateKey): Promise<string> {
  const id = await saveGoal(null, { name: 'Emergency fund', kind: 'goal', target: paise(Math.ceil(gap / 100) * 100), dueOn: by, dueMonth: null, dueDay: null, accountId: null });
  await setCheckupSettings({ goalId: id }).catch(() => undefined);
  return id;
}

// ---------------------------------------------------------------------------
// The month review

export interface ReviewStep {
  step: StepKey | null;
  ready: number | null;
  /** Ready money against the month before's review, or null when there was none. */
  change: number | null;
  checkup: Checkup;
}

/**
 * The ladder for a month's review, for the full months up to and including
 * `month`, with ready money kept in the metadata so next month can show the
 * change. The first one worked out for a month stands. Quietly skips keeping
 * it when offline.
 */
export async function reviewStep(month: MonthKey): Promise<ReviewStep> {
  const settings = checkupSettings();
  const { checkup } = await loadCheckup(addMonths(month, 1));
  const kept = settings.history[month];
  const ready = kept?.ready ?? checkup.safety?.ready ?? null;
  const step = kept ? kept.step : checkup.now;
  const before = settings.history[addMonths(month, -1)];
  if (!kept && ready !== null) {
    const history = Object.fromEntries(
      Object.entries({ ...settings.history, [month]: { ready, step } })
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .slice(-12),
    );
    await setCheckupSettings({ history }).catch(() => undefined);
  }
  return { step, ready, change: before === undefined || ready === null ? null : ready - before.ready, checkup };
}

/**
 * The numbers for the AI write-up, in whole units of the home currency; shares
 * end in "Percent" so the write-up may quote them. Kept on the phone the first
 * time they are worked out for a month, so balances moving later don't change
 * the facts and queue the write-up again.
 */
export async function checkupFacts(month: MonthKey): Promise<MonthReviewFacts['checkup']> {
  const key = `checkup.ladder.${month}`;
  // A month written up with decision 0064's score keeps those facts, so its write-up isn't asked for again.
  const kept = (await kvGet(key)) ?? (await kvGet(`checkup.facts.${month}`));
  if (kept !== null) return JSON.parse(kept) as MonthReviewFacts['checkup'];
  const { checkup } = await loadCheckup(addMonths(month, 1));
  const whole = (v: number) => Math.round(v / 100);
  const pct = (v: number | null) => (v === null ? null : Math.round(v * 100));
  const s = checkup.safety;
  const facts: NonNullable<MonthReviewFacts['checkup']> = {
    step: checkup.now,
    safetyNet: s ? { target: whole(s.target), ready: whole(s.ready), gap: whole(s.gap), monthsOnEssentials: Math.round(s.monthsOnEssentials * 10) / 10 } : null,
    keptPercent: pct(checkup.growing.keptShare),
    budgetsOverAgain: checkup.spending.overAgain.map((b) => ({ category: b.name, months: b.overRun, usual: whole(b.usual), budget: whole(b.limit) })),
    cards: checkup.debt.cards.filter((c) => !c.ok).map((c) => ({ usePercent: pct(c.use)!, payDown: whole(c.payDown) })),
    loanPercent: pct(checkup.debt.debtShare),
  };
  await kvSet(key, JSON.stringify(facts));
  return facts;
}
