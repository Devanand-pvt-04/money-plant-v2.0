/**
 * NW-8 (decisions 0064, 0065): the money check-up as a ladder of five steps.
 * The user is on the first step not yet done; each step carries the numbers
 * behind it, and the ladder picks up to three moves for the month. Plain sums
 * over facts gathered on the phone; the words live with the screens.
 *
 * Amounts are minor units of the home currency. Shares are plain numbers
 * (never amounts), so floating point is fine for them.
 */

import type { MonthKey } from './budget';
import { addMonthsToDate, type DateKey } from './schedule';

export type StepKey = 'bills' | 'safety' | 'debt' | 'spending' | 'growing';
export const STEP_ORDER: readonly StepKey[] = ['bills', 'safety', 'debt', 'spending', 'growing'];

/** The aims, each shown on the page beside its number. One table, no hidden maths. */
export const CHECKUP_AIMS = {
  /** Card use at or under this share of the limit. */
  cardUse: 0.3,
  /** Loan payments at or under this share of income. */
  debt: 0.3,
  /** Money kept at or above this share of income. */
  savings: 0.2,
  /** A budget over this many full months running needs a new amount. */
  overMonths: 2,
  /** A budget whose spending stayed under this share of it every month is far under. */
  farUnder: 0.5,
  /** Money a friend has owed with no movement for this many days. */
  owedDays: 60,
  /** Card interest or fees within this many days keep debt from being under control. */
  chargeDays: 90,
  /** Under this share of spending filed in a category, the numbers may be off. */
  filed: 0.9,
  /** Days ahead that "bills covered" looks. */
  billDays: 30,
} as const;

// ---------------------------------------------------------------------------
// Essentials

/** Standard category keys that count as essential by default, with their sub-categories. */
export const ESSENTIAL_KEYS: readonly string[] = ['housing', 'bills', 'food.groceries', 'transport', 'health', 'education', 'loans', 'insurance', 'family.support'];

/** Whether a standard key is essential by default: one of ESSENTIAL_KEYS or under one. */
export function essentialByDefault(key: string | null): boolean {
  if (!key) return false;
  return ESSENTIAL_KEYS.some((k) => key === k || key.startsWith(`${k}.`));
}

/**
 * Whether a category is essential: the user's own tick on it, else on its
 * parent, else its key's default.
 */
export function isEssential(
  category: { id: string; key: string | null; parentId: string | null },
  parent: { id: string; key: string | null } | null,
  choice: { in: readonly string[]; out: readonly string[] },
): boolean {
  if (choice.in.includes(category.id)) return true;
  if (choice.out.includes(category.id)) return false;
  if (parent) {
    if (choice.in.includes(parent.id)) return true;
    if (choice.out.includes(parent.id)) return false;
  }
  return essentialByDefault(category.key) || (parent !== null && essentialByDefault(parent.key));
}

/** Safety net months to pick from; 6 by default, 9 with an irregular income. */
export const EMERGENCY_MONTH_CHOICES = [3, 6, 9, 12] as const;
export const defaultEmergencyMonths = (irregularIncome: boolean): number => (irregularIncome ? 9 : 6);

// ---------------------------------------------------------------------------
// Step 1: bills covered

export interface BillsFacts {
  /** Money in the spending accounts, less goal set-asides. */
  money: number;
  /** Recurring payments and card bills in the next 30 days. */
  items: { date: DateKey; amount: number; title: string }[];
}

export interface Bills {
  money: number;
  due: number;
  items: BillsFacts['items'];
  /** The first bill's date the money doesn't stretch to, or null. */
  shortOn: DateKey | null;
  done: boolean;
}

export function billsCovered(f: BillsFacts): Bills {
  const items = [...f.items].sort((a, b) => a.date.localeCompare(b.date));
  let paid = 0;
  let shortOn: DateKey | null = null;
  for (const item of items) {
    paid += item.amount;
    if (paid > f.money && shortOn === null) shortOn = item.date;
  }
  return { money: f.money, due: paid, items, shortOn, done: shortOn === null };
}

// ---------------------------------------------------------------------------
// Step 2: the safety net

export interface SafetyFacts {
  /** A month of essentials: the essential categories' average plus yearly costs ÷ 12; null with no full month yet. */
  essentialMonthly: number | null;
  /** A month of all spending, for the "on full spending" line. */
  fullMonthly: number | null;
  months: number;
  /** Money in the counted accounts. */
  counted: number;
  /** Recurring payments and card bills still due this month. */
  dueThisMonth: number;
  /** Money set aside for goals other than the emergency fund. */
  otherAsides: number;
  /** What the user puts by each month toward it: their own goal's amount, else the usual money kept. */
  monthly: number | null;
  today: DateKey;
}

export interface Safety {
  target: number;
  ready: number;
  gap: number;
  /** How long ready money lasts on essentials only, and on full spending. */
  monthsOnEssentials: number;
  monthsOnFull: number | null;
  done: boolean;
  /** Whole months to close the gap at `monthly`, and the month that gets there; null without a monthly amount. */
  monthsToGo: number | null;
  by: DateKey | null;
}

export function safetyNet(f: SafetyFacts): Safety | null {
  if (f.essentialMonthly === null || f.essentialMonthly <= 0) return null;
  const target = f.essentialMonthly * f.months;
  const ready = Math.max(0, f.counted - f.dueThisMonth - f.otherAsides);
  const gap = Math.max(0, target - ready);
  const monthsToGo = gap === 0 ? 0 : f.monthly !== null && f.monthly > 0 ? Math.ceil(gap / f.monthly) : null;
  return {
    target,
    ready,
    gap,
    monthsOnEssentials: ready / f.essentialMonthly,
    monthsOnFull: f.fullMonthly !== null && f.fullMonthly > 0 ? ready / f.fullMonthly : null,
    done: gap === 0,
    monthsToGo,
    by: monthsToGo === null ? null : `${addMonthsToDate(f.today, monthsToGo).slice(0, 7)}-01`,
  };
}

/** The monthly amount that closes `gap` by `months` from now, rounded up to the whole unit (100 minor units). */
export function monthlyFor(gap: number, months: number): number {
  return Math.ceil(gap / Math.max(1, months) / 100) * 100;
}

// ---------------------------------------------------------------------------
// Step 3: debt under control

export interface CardFacts {
  id: string;
  name: string;
  owed: number;
  limit: number;
  nextStatement: DateKey | null;
  /** The latest bill's due date has passed and it isn't cleared. */
  overdue: boolean;
  /** Interest and fees on the card in the last 90 days. */
  charges: number;
}

export interface LoanFacts {
  id: string;
  name: string;
  owed: number;
  /** Average monthly payment over the last three full months. */
  monthly: number;
}

export interface OwedFacts {
  personId: string;
  name: string;
  amount: number;
  /** The last money movement with them. */
  since: DateKey;
}

export interface DebtFacts {
  cards: CardFacts[];
  loans: LoanFacts[];
  monthlyIncome: number | null;
  owedToYou: OwedFacts[];
  today: DateKey;
}

export interface CardCheck extends CardFacts {
  use: number;
  /** What to pay before the statement date to bring use to 30%; 0 when already there. */
  payDown: number;
  ok: boolean;
}

export interface LoanCheck extends LoanFacts {
  /** Months to pay it off at its usual payment; null with no payments. */
  monthsLeft: number | null;
}

export interface Debt {
  cards: CardCheck[];
  loans: LoanCheck[];
  monthlyDebt: number;
  /** Loan payments as a share of income; null without income. */
  debtShare: number | null;
  /** Money friends have owed for more than 60 days. */
  owedToYou: OwedFacts[];
  hasData: boolean;
  done: boolean;
}

const daysBetweenKeys = (a: DateKey, b: DateKey) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export function debtCheck(f: DebtFacts): Debt {
  const cards = f.cards
    .filter((c) => c.limit > 0)
    .map((c): CardCheck => {
      const owed = Math.max(0, c.owed);
      const use = owed / c.limit;
      const payDown = Math.max(0, owed - Math.floor(c.limit * CHECKUP_AIMS.cardUse));
      return { ...c, owed, use, payDown, ok: payDown === 0 && !c.overdue && c.charges === 0 };
    });
  const loans = f.loans.map((l): LoanCheck => ({ ...l, monthsLeft: l.monthly > 0 && l.owed > 0 ? Math.ceil(l.owed / l.monthly) : l.owed <= 0 ? 0 : null }));
  const monthlyDebt = loans.reduce((s, l) => s + l.monthly, 0);
  const debtShare = f.monthlyIncome !== null && f.monthlyIncome > 0 ? monthlyDebt / f.monthlyIncome : null;
  const owedToYou = f.owedToYou.filter((o) => o.amount > 0 && daysBetweenKeys(o.since, f.today) > CHECKUP_AIMS.owedDays).sort((a, b) => b.amount - a.amount);
  const hasData = cards.length > 0 || loans.length > 0;
  const done = cards.every((c) => c.ok) && (debtShare === null || debtShare <= CHECKUP_AIMS.debt);
  return { cards, loans, monthlyDebt, debtShare, owedToYou, hasData, done };
}

// ---------------------------------------------------------------------------
// Step 4: spending in plan

export interface BudgetFacts {
  categoryId: string;
  name: string;
  /** This month's budget. */
  limit: number;
  /** Spent in each of the last full months, newest first, with that month's budget (null when it had none). */
  months: { spent: number; limit: number | null }[];
}

export interface SpendingFacts {
  budgets: BudgetFacts[];
  /** From Worth a look (HOME-5): subscriptions still being paid, price rises and this quarter's bank charges. */
  subscriptions: { count: number; yearly: number };
  priceRises: number;
  charges: number;
}

export interface BudgetCheck extends BudgetFacts {
  /** Full months over budget in a row, newest first. */
  overRun: number;
  /** The average spent over the months with data, rounded up to the whole unit. */
  usual: number;
  /** Under half the budget every month with data. */
  farUnder: boolean;
}

export interface Spending {
  budgets: BudgetCheck[];
  overAgain: BudgetCheck[];
  farUnder: BudgetCheck[];
  subscriptions: SpendingFacts['subscriptions'];
  priceRises: number;
  charges: number;
  /** No budgets at all: the move is to set some. */
  noBudgets: boolean;
  done: boolean;
}

export function spendingCheck(f: SpendingFacts): Spending {
  const budgets = f.budgets.map((b): BudgetCheck => {
    let overRun = 0;
    for (const m of b.months) {
      if (m.limit === null || m.spent <= m.limit) break;
      overRun++;
    }
    const withData = b.months.filter((m) => m.spent > 0);
    const usual = withData.length === 0 ? 0 : Math.ceil(withData.reduce((s, m) => s + m.spent, 0) / withData.length / 100) * 100;
    const budgeted = b.months.filter((m) => m.limit !== null && m.limit > 0);
    const farUnder = budgeted.length >= 2 && budgeted.every((m) => m.spent < m.limit! * CHECKUP_AIMS.farUnder);
    return { ...b, overRun, usual, farUnder };
  });
  const overAgain = budgets.filter((b) => b.overRun >= CHECKUP_AIMS.overMonths).sort((a, b) => b.overRun - a.overRun || b.usual - b.limit - (a.usual - a.limit));
  const farUnder = budgets.filter((b) => b.farUnder);
  const noBudgets = budgets.length === 0;
  return { budgets, overAgain, farUnder, subscriptions: f.subscriptions, priceRises: f.priceRises, charges: f.charges, noBudgets, done: !noBudgets && overAgain.length === 0 };
}

// ---------------------------------------------------------------------------
// Step 5: growing

export interface GrowingFacts {
  /** Each of the last full months, newest first. */
  months: { month: MonthKey; income: number; spent: number; invested: number }[];
  goalsBehind: { id: string; name: string; behind: number; monthly: number }[];
  /** SIPs and deposit instalments whose due date passed unpaid. */
  missed: { id: string; name: string; due: DateKey }[];
  /** Ready money above the safety net target, when the target is met; else 0. */
  aboveNet: number;
  /** A month of full spending, kept on top of the safety net before anything counts as idle. */
  buffer: number;
  /** The user's latest fixed deposit rate, in basis points, or null. */
  depositRateBp: number | null;
}

export interface Growing {
  months: (GrowingFacts['months'][number] & { kept: number })[];
  /** Kept ÷ income over the months with income; null with none. */
  keptShare: number | null;
  /** Kept a month on average, over the months with income; null with none. */
  keptMonthly: number | null;
  /** Invested ÷ kept over those months, when anything was kept. */
  investedShare: number | null;
  goalsBehind: GrowingFacts['goalsBehind'];
  missed: GrowingFacts['missed'];
  idle: number;
  /** What `idle` would earn in a year at the user's own deposit rate. */
  idleEarns: number | null;
  hasData: boolean;
  done: boolean;
}

export function growingCheck(f: GrowingFacts): Growing {
  const months = f.months.map((m) => ({ ...m, kept: m.income - m.spent }));
  const withIncome = months.filter((m) => m.income > 0);
  const income = withIncome.reduce((s, m) => s + m.income, 0);
  const kept = withIncome.reduce((s, m) => s + m.kept, 0);
  const invested = withIncome.reduce((s, m) => s + m.invested, 0);
  const keptShare = income > 0 ? kept / income : null;
  const keptMonthly = withIncome.length > 0 ? Math.round(kept / withIncome.length) : null;
  const idle = Math.max(0, f.aboveNet - f.buffer);
  const idleEarns = idle > 0 && f.depositRateBp !== null && f.depositRateBp > 0 ? Math.round((idle * f.depositRateBp) / 10_000) : null;
  const done = keptShare !== null && keptShare >= CHECKUP_AIMS.savings && f.goalsBehind.length === 0 && f.missed.length === 0;
  return {
    months,
    keptShare,
    keptMonthly,
    investedShare: kept > 0 ? Math.min(1, invested / kept) : null,
    goalsBehind: f.goalsBehind,
    missed: f.missed,
    idle,
    idleEarns,
    hasData: keptShare !== null,
    done,
  };
}

// ---------------------------------------------------------------------------
// The ladder

export interface TrustFacts {
  /** Share of the last three months' spending filed in a category (not Uncategorised); null with no spending. */
  filedShare: number | null;
  pending: number;
  /** Bank and card accounts with no entry in 30 days. */
  quiet: string[];
}

export interface CheckupFacts {
  bills: BillsFacts | null;
  safety: SafetyFacts;
  debt: DebtFacts;
  spending: SpendingFacts;
  growing: GrowingFacts;
  trust: TrustFacts;
}

export type StepState = 'done' | 'todo' | 'nodata';

export type Move =
  | { kind: 'bills'; shortOn: DateKey; amount: number }
  | { kind: 'safety'; gap: number; monthly: number | null }
  | { kind: 'budget'; categoryId: string; name: string; months: number; usual: number }
  | { kind: 'set_budgets' }
  | { kind: 'card'; cardId: string; name: string; amount: number; before: DateKey | null }
  | { kind: 'card_overdue'; cardId: string; name: string }
  | { kind: 'subscriptions'; count: number; yearly: number }
  | { kind: 'friend'; personId: string; name: string; amount: number }
  | { kind: 'goal'; goalId: string; name: string; monthly: number }
  | { kind: 'review'; pending: number };

export interface Checkup {
  bills: Bills | null;
  safety: Safety | null;
  debt: Debt;
  spending: Spending;
  growing: Growing;
  trust: TrustFacts & { low: boolean };
  states: Record<StepKey, StepState>;
  /** The step the user is on: the first not done. Null when every step with data is done. */
  now: StepKey | null;
  /** Up to three moves for the month, the step the user is on first. */
  moves: Move[];
}

export const MAX_MOVES = 3;

function movesFor(step: StepKey, c: Omit<Checkup, 'states' | 'now' | 'moves'>, monthly: number | null): Move[] {
  switch (step) {
    case 'bills':
      return c.bills?.shortOn ? [{ kind: 'bills', shortOn: c.bills.shortOn, amount: c.bills.due - c.bills.money }] : [];
    case 'safety':
      return c.safety && !c.safety.done ? [{ kind: 'safety', gap: c.safety.gap, monthly }] : [];
    case 'debt':
      return [
        ...c.debt.cards.filter((card) => card.overdue).map((card): Move => ({ kind: 'card_overdue', cardId: card.id, name: card.name })),
        ...c.debt.cards
          .filter((card) => card.payDown > 0)
          .sort((a, b) => b.payDown - a.payDown)
          .map((card): Move => ({ kind: 'card', cardId: card.id, name: card.name, amount: card.payDown, before: card.nextStatement })),
        ...c.debt.owedToYou.slice(0, 1).map((o): Move => ({ kind: 'friend', personId: o.personId, name: o.name, amount: o.amount })),
      ];
    case 'spending':
      return [
        ...(c.spending.noBudgets ? [{ kind: 'set_budgets' } as Move] : []),
        ...c.spending.overAgain.map((b): Move => ({ kind: 'budget', categoryId: b.categoryId, name: b.name, months: b.overRun, usual: b.usual })),
        ...(c.spending.subscriptions.count > 0 ? [{ kind: 'subscriptions', ...c.spending.subscriptions } as Move] : []),
      ];
    case 'growing':
      return c.growing.goalsBehind.map((g): Move => ({ kind: 'goal', goalId: g.id, name: g.name, monthly: g.monthly }));
  }
}

export function moneyCheckup(f: CheckupFacts): Checkup {
  const parts = {
    bills: f.bills ? billsCovered(f.bills) : null,
    safety: safetyNet(f.safety),
    debt: debtCheck(f.debt),
    spending: spendingCheck(f.spending),
    growing: growingCheck(f.growing),
    trust: { ...f.trust, low: (f.trust.filedShare !== null && f.trust.filedShare < CHECKUP_AIMS.filed) || f.trust.pending > 0 },
  };
  const states: Record<StepKey, StepState> = {
    bills: parts.bills === null ? 'nodata' : parts.bills.done ? 'done' : 'todo',
    safety: parts.safety === null ? 'nodata' : parts.safety.done ? 'done' : 'todo',
    debt: !parts.debt.hasData ? (parts.debt.owedToYou.length > 0 ? 'todo' : 'nodata') : parts.debt.done ? 'done' : 'todo',
    spending: parts.spending.done ? 'done' : 'todo',
    growing: !parts.growing.hasData ? 'nodata' : parts.growing.done ? 'done' : 'todo',
  };
  const now = STEP_ORDER.find((s) => states[s] === 'todo') ?? null;
  const ordered = now ? [now, ...STEP_ORDER.filter((s) => s !== now)] : [...STEP_ORDER];
  const moves = ordered.flatMap((s) => movesFor(s, parts, f.safety.monthly));
  // With entries waiting in Review, clearing them comes first: every number depends on it.
  if (f.trust.pending > 0 && parts.trust.filedShare !== null && parts.trust.filedShare < CHECKUP_AIMS.filed) moves.unshift({ kind: 'review', pending: f.trust.pending });
  return { ...parts, states, now, moves: moves.slice(0, MAX_MOVES) };
}
