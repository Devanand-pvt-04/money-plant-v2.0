import { paise, type Paise } from './money';
import { addMonths, type MonthKey } from './budget';
import { currencyInfo, type CurrencyCode } from './currency';

/** One budgetable category in a month review (BUD-4). */
export interface ReviewLine {
  categoryId: string;
  /** Spent in the reviewed month, sub-categories included. */
  spent: Paise;
  /** The budget that counted in the reviewed month, carries included, or null. */
  limit: Paise | null;
  /**
   * BUD-5: the budget set for every month, before carries, when it differs
   * from `limit`. Suggestions change this amount, so they compare against it:
   * an overspend taken off must not read as a smaller budget to raise.
   */
  everyMonth?: Paise | null;
  /** Spent in the 3 months before, oldest first. */
  previous: readonly Paise[];
  /**
   * Whether a new budget can be offered: a top-level category with no budget
   * on it or its sub-categories, so accepting never overlaps another budget.
   */
  canStart: boolean;
  /** Decision 0044: unusually large entries to leave out of its suggestion. */
  oneOffs?: readonly OneOff[];
}

export interface Overspend {
  categoryId: string;
  spent: Paise;
  limit: Paise;
  over: Paise;
  /** Average of the 3 months before, for "usually". */
  average: Paise;
}

/** BUD-4: the budgets that went over in the reviewed month, largest overspend first. */
export function overspends(lines: readonly ReviewLine[]): Overspend[] {
  return lines
    .filter((line): line is ReviewLine & { limit: Paise } => line.limit !== null && line.spent > line.limit)
    .map((line) => ({
      categoryId: line.categoryId,
      spent: line.spent,
      limit: line.limit,
      over: paise(line.spent - line.limit),
      average: average(line.previous),
    }))
    .sort((a, b) => b.over - a.over);
}

export type SuggestionKind = 'raise' | 'lower' | 'start';

/** An entry left out of a suggestion because it was unusually large and didn't repeat (decision 0044). */
export interface OneOff {
  transactionId: string;
  place: string;
  amount: Paise;
  occurredAt: string;
  /** Which of the 3 months it fell in, oldest first. */
  monthIndex: number;
}

export interface BudgetSuggestion {
  categoryId: string;
  kind: SuggestionKind;
  current: Paise | null;
  /** The typical month: the middle of the 3, one-offs left out, to the nearest step. */
  suggested: Paise;
  /** The lowest of the 3 months and the highest, to the nearest step, for picking (decision 0044). */
  lean: Paise;
  roomy: Paise;
  /** What was spent in each of the 3 months, oldest first, one-offs included. */
  months: Paise[];
  oneOffs: OneOff[];
}

/** A category needs a typical month this large before the review offers it a budget. */
export const START_MIN = 200_000; // ₹2,000
/** Spending under this share of the budget in every month suggests lowering it. */
export const LOWER_BELOW = 0.75;
/** At most this many new budgets are offered at once. */
export const MAX_STARTS = 3;
/** Decision 0044: review suggestions round to the nearest ₹100. */
export const REVIEW_STEP = 10_000;

/** Rounds to the nearest `step`, halves up. */
export function roundToStep(amount: number, step: number): Paise {
  return paise(Math.round(amount / step) * step);
}

/** The middle value; for an even count, the mean of the middle two. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** An entry counts as a one-off when it is this many times the category's typical entry. */
export const ONE_OFF_TIMES = 3;
/** ...and at least this large, so a ₹600 dinner in a ₹150-coffee category isn't one. */
export const ONE_OFF_MIN = 150_000; // ₹1,500
/** At most this many one-offs are left out of one category. */
const MAX_ONE_OFFS = 2;

/**
 * Decision 0044: the entries to leave out of a category's suggestion. An
 * entry is a one-off when it is at least ONE_OFF_TIMES the category's median
 * entry and at least `min`, and its place has no other entry of even half
 * its size in the 3 months. Needs 5 entries to know what is typical.
 */
export function findOneOffs(
  entries: readonly { transactionId: string; place: string; amount: Paise; occurredAt: string; monthIndex: number }[],
  min: number = ONE_OFF_MIN,
): OneOff[] {
  const spending = entries.filter((e) => e.amount > 0);
  if (spending.length < 5) return [];
  const typical = median(spending.map((e) => e.amount));
  return spending
    .filter((e) => e.amount >= min && e.amount >= typical * ONE_OFF_TIMES)
    .filter((e) => !spending.some((other) => other !== e && other.place === e.place && other.amount * 2 >= e.amount))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, MAX_ONE_OFFS)
    .map((e) => ({ transactionId: e.transactionId, place: e.place, amount: e.amount, occurredAt: e.occurredAt, monthIndex: e.monthIndex }));
}

/**
 * BUD-4 (decision 0044): budget changes to offer, from the reviewed month and
 * the 2 before it.
 * - raise: over the budget in at least 2 of the 3 months;
 * - lower: under 3/4 of the budget in all 3 months;
 * - start: no budget yet, with a typical month of ₹2,000 or more (the largest 3).
 * The amount is the middle month (median) with one-offs left out, rounded to
 * the nearest ₹100, so one unusual month or purchase doesn't drag it. Earlier
 * months are compared with today's budget, since that's the one being changed.
 */
export function reviewSuggestions(
  lines: readonly ReviewLine[],
  /** For a home currency other than the rupee (decision 0017): its rounding step and its start minimum. */
  options: { step?: number; startMin?: number } = {},
): BudgetSuggestion[] {
  const step = options.step ?? REVIEW_STEP;
  const startMin = options.startMin ?? START_MIN;
  const raises: BudgetSuggestion[] = [];
  const lowers: BudgetSuggestion[] = [];
  const starts: BudgetSuggestion[] = [];
  for (const line of lines) {
    const months = [...line.previous.slice(-2), line.spent].map((m) => paise(Math.max(0, m)));
    if (months.every((m) => m === 0)) continue;
    const oneOffs = [...(line.oneOffs ?? [])];
    const without = months.map((m, i) => Math.max(0, m - oneOffs.filter((o) => o.monthIndex === i).reduce((sum, o) => sum + o.amount, 0)));
    const suggested = roundToStep(median(without), step);
    if (suggested <= 0) continue;
    const lean = paise(Math.min(suggested, roundToStep(Math.min(...without), step)));
    const roomy = paise(Math.max(suggested, roundToStep(Math.max(...without), step)));
    const base = { categoryId: line.categoryId, suggested, lean, roomy, months, oneOffs };
    if (line.limit === null) {
      if (line.canStart && suggested >= startMin) starts.push({ ...base, kind: 'start', current: null });
      continue;
    }
    const limit = line.everyMonth ?? line.limit;
    const overCount = months.filter((spent) => spent > limit).length;
    if (overCount >= 2 && suggested > limit) raises.push({ ...base, kind: 'raise', current: limit });
    else if (months.every((spent) => spent < limit * LOWER_BELOW) && suggested < limit) lowers.push({ ...base, kind: 'lower', current: limit });
  }
  const gap = (s: BudgetSuggestion) => Math.abs(s.suggested - (s.current ?? 0));
  return [
    ...raises.sort((a, b) => gap(b) - gap(a)),
    ...lowers.sort((a, b) => gap(b) - gap(a)),
    ...starts.sort((a, b) => b.suggested - a.suggested).slice(0, MAX_STARTS),
  ];
}

/**
 * Decision 0044: an ignored suggestion stays in that month's review, under
 * Ignored. A later month's review offers it again only when the amount moved
 * by more than this share, so the finer rounding doesn't ask every month.
 */
export const IGNORE_MOVE = 0.1;

export function stillIgnored(ignored: { amount: number; month: string | null }, suggestion: { suggested: number }, reviewed: string): 'here' | 'hidden' | 'ask' {
  if (ignored.month === reviewed) return 'here';
  return Math.abs(suggestion.suggested - ignored.amount) <= ignored.amount * IGNORE_MOVE ? 'hidden' : 'ask';
}

function average(values: readonly Paise[]): Paise {
  if (values.length === 0) return paise(0);
  return paise(Math.round(values.reduce((sum, v) => sum + v, 0) / values.length));
}

/** One spending entry for the habit facts (decision 0044), with its local date and hour worked out on the phone. */
export interface HabitItem {
  amount: Paise;
  /** The shop, spellings grouped. */
  place: string;
  /** Local "YYYY-MM-DD". */
  date: string;
  /** Local hour, 0 to 23. */
  hour: number;
}

/** Decision 0044: how the month's spending behaved, worked out on the phone so the AI never does arithmetic. */
export interface SpendingHabits {
  entries: number;
  averageEntry: Paise;
  /** Average spent per weekday and per Saturday or Sunday, over the days counted. */
  weekdayDaily: Paise;
  weekendDaily: Paise;
  /** weekendDaily / weekdayDaily to one decimal, or null when either is 0. */
  weekendTimes: number | null;
  /** Payments under `under`. */
  small: { under: Paise; count: number; amount: Paise; percent: number };
  /** Payments from 10 pm to 5 am. */
  lateNight: { count: number; amount: Paise; percent: number };
  /** Days 1 to 15. */
  firstHalf: { amount: Paise; percent: number };
  noSpendDays: number;
  daysCounted: number;
  busiestDay: { date: string; amount: Paise } | null;
  busiestWeekday: { day: string; amount: Paise } | null;
  topPlaces: { place: string; amount: Paise; count: number }[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Decision 0044: "small" payments are under ₹300 for a rupee ledger. */
export const SMALL_PAYMENT = 30_000;
const LATE_FROM = 22;
const LATE_UNTIL = 5;

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Weekday of a "YYYY-MM-DD", 0 for Sunday, independent of the time zone. */
function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Decision 0044: the month's habits. `days` are the local dates counted:
 * the whole month, or up to today for a month still open. Refunds (negative
 * amounts) lower totals but aren't payments.
 */
export function spendingHabits(items: readonly HabitItem[], days: readonly string[], options: { smallUnder?: number; topPlaces?: number } = {}): SpendingHabits {
  const under = options.smallUnder ?? SMALL_PAYMENT;
  const counted = new Set(days);
  const inMonth = items.filter((i) => counted.has(i.date));
  const payments = inMonth.filter((i) => i.amount > 0);
  const total = Math.max(0, inMonth.reduce((sum, i) => sum + i.amount, 0));
  const byDay = new Map<string, number>();
  for (const i of inMonth) byDay.set(i.date, (byDay.get(i.date) ?? 0) + i.amount);

  const weekendDays = days.filter((d) => [0, 6].includes(weekdayOf(d)));
  const weekDays = days.filter((d) => ![0, 6].includes(weekdayOf(d)));
  const sumOver = (ds: readonly string[]) => ds.reduce((sum, d) => sum + Math.max(0, byDay.get(d) ?? 0), 0);
  const weekdayDaily = paise(weekDays.length > 0 ? Math.round(sumOver(weekDays) / weekDays.length) : 0);
  const weekendDaily = paise(weekendDays.length > 0 ? Math.round(sumOver(weekendDays) / weekendDays.length) : 0);

  const small = payments.filter((i) => i.amount < under);
  const smallAmount = small.reduce((sum, i) => sum + i.amount, 0);
  const late = payments.filter((i) => i.hour >= LATE_FROM || i.hour < LATE_UNTIL);
  const lateAmount = late.reduce((sum, i) => sum + i.amount, 0);
  const firstHalf = Math.max(0, inMonth.filter((i) => Number(i.date.slice(8)) <= 15).reduce((sum, i) => sum + i.amount, 0));

  let busiestDay: SpendingHabits['busiestDay'] = null;
  for (const [date, amount] of byDay) if (amount > 0 && (!busiestDay || amount > busiestDay.amount)) busiestDay = { date, amount: paise(amount) };
  const byWeekday = new Array<number>(7).fill(0);
  for (const [date, amount] of byDay) byWeekday[weekdayOf(date)]! += Math.max(0, amount);
  const topWeekday = byWeekday.indexOf(Math.max(...byWeekday));
  const places = new Map<string, { amount: number; count: number }>();
  for (const i of payments) {
    const p = places.get(i.place) ?? { amount: 0, count: 0 };
    places.set(i.place, { amount: p.amount + i.amount, count: p.count + 1 });
  }

  return {
    entries: payments.length,
    averageEntry: paise(payments.length > 0 ? Math.round(payments.reduce((sum, i) => sum + i.amount, 0) / payments.length) : 0),
    weekdayDaily,
    weekendDaily,
    weekendTimes: weekdayDaily > 0 && weekendDaily > 0 ? Math.round((weekendDaily / weekdayDaily) * 10) / 10 : null,
    small: { under: paise(under), count: small.length, amount: paise(smallAmount), percent: share(smallAmount, total) },
    lateNight: { count: late.length, amount: paise(lateAmount), percent: share(lateAmount, total) },
    firstHalf: { amount: paise(firstHalf), percent: share(firstHalf, total) },
    noSpendDays: days.filter((d) => !payments.some((i) => i.date === d)).length,
    daysCounted: days.length,
    busiestDay,
    busiestWeekday: byWeekday[topWeekday]! > 0 ? { day: WEEKDAYS[topWeekday]!, amount: paise(byWeekday[topWeekday]!) } : null,
    topPlaces: [...places]
      .filter(([place]) => place !== '')
      .map(([place, p]) => ({ place, amount: paise(p.amount), count: p.count }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, options.topPlaces ?? 5),
  };
}

/**
 * Decision 0012: the facts the phone sends for an AI month review, taken from
 * the review it already shows, so the write-up and the numbers can't disagree.
 * Amounts are whole units of `currency` for the model to read; they are display figures,
 * never written back to the ledger. Payee names carry no long digit runs.
 */
export interface MonthReviewFacts {
  /** "October 2026". */
  month: string;
  /** The home currency every amount below is in (decision 0017). */
  currency: CurrencyCode;
  spent: number;
  /** The month's total budget, or null with no budgets. */
  budget: number | null;
  inBudgets: number;
  outside: number;
  income: number;
  /** Income minus spending; negative when more went out than came in. */
  kept: number;
  /** Budget minus spending in budgets; negative when over, null with no budgets. */
  budgetLeft: number | null;
  overspends: {
    category: string;
    spent: number;
    limit: number;
    over: number;
    /** Average of the 3 months before, or null when there was nothing. */
    usual: number | null;
    payees: { payee: string; amount: number; count: number }[];
    largest: { id: string; payee: string; amount: number; date: string }[];
  }[];
  /** Top-level categories by spending, with their usual. */
  biggest: { category: string; spent: number; usual: number | null }[];
  uncategorised: { count: number; amount: number } | null;
  suggestions: { category: string; kind: SuggestionKind; current: number | null; suggested: number }[];
  /** Decision 0044: the month's habits, in whole units of `currency`; missing from phones before it. */
  habits?: {
    entries: number;
    averageEntry: number;
    weekdayDaily: number;
    weekendDaily: number;
    weekendTimes: number | null;
    small: { under: number; count: number; amount: number; percent: number };
    lateNight: { count: number; amount: number; percent: number };
    firstHalf: { amount: number; percent: number };
    noSpendDays: number;
    daysCounted: number;
    busiestDay: { date: string; amount: number } | null;
    busiestWeekday: { day: string; amount: number } | null;
    topPlaces: { place: string; amount: number; count: number }[];
    /** Share of money in that was kept, or null with no income. */
    keptPercent: number | null;
    /** Top-level categories that moved most against their usual. */
    vsUsual: { category: string; spent: number; usual: number; change: number; percent: number }[];
  };
  /**
   * BUD-7 (decision 0064): goals and yearly costs, in whole units of `currency`:
   * what is saved, how far behind an even path, and the monthly set-aside that
   * gets it back on track. Missing from phones before it.
   */
  goals?: { name: string; target: number; saved: number; behind: number; monthly: number; due: string }[];
  /**
   * NW-8 (decision 0065): the money check-up ladder in whole units: the step
   * the user is on, the safety net, money kept and what to fix. Phones before
   * it sent decision 0064's score instead.
   */
  checkup?: {
    step: 'bills' | 'safety' | 'debt' | 'spending' | 'growing' | null;
    safetyNet: { target: number; ready: number; gap: number; monthsOnEssentials: number } | null;
    keptPercent: number | null;
    budgetsOverAgain: { category: string; months: number; usual: number; budget: number }[];
    cards: { usePercent: number; payDown: number }[];
    loanPercent: number | null;
  };
}

/** The AI's write-up for a month review: checked by the worker against the facts it was given. */
export interface MonthReviewWriteUp {
  summary: string;
  /** One per overspent budget at most, by the facts' category name. */
  causes: { category: string; text: string; transactionIds: string[] }[];
  /** Decision 0044: habits, what went well and what to try next month; missing from write-ups before it. */
  habits?: { title: string; text: string }[];
  wentWell?: string[];
  tryNext?: string[];
}

/**
 * Minor units to whole major units of their currency for the facts (paise to
 * rupees, cents to dollars), rounded half away from zero. Integer arithmetic.
 */
export function wholeUnits(amount: Paise, currency: CurrencyCode): number {
  const unit = 10 ** currencyInfo(currency).decimals;
  const abs = Math.abs(amount);
  const whole = Math.floor(abs / unit) + (2 * (abs % unit) >= unit ? 1 : 0);
  return amount < 0 ? -whole : whole;
}

/** BUD-4 (decision 0066): when a month's review opens, on the phone's clock: 12 am on its last day. */
export function reviewOpensAt(month: MonthKey): Date {
  const [year, m] = addMonths(month, 1).split('-').map(Number) as [number, number];
  return new Date(year, m - 1, 0);
}

/** BUD-4 (decision 0066): whether `month`'s review is open at `now`: all of its last day, and after. */
export function reviewWindowOpen(month: MonthKey, now: Date): boolean {
  return now.getTime() >= reviewOpensAt(month).getTime();
}

/** BUD-4 (decision 0066): one entry as a month review last showed it. */
export interface SeenEntry {
  amount: number;
  categoryId: string;
  place: string;
  /** When it happened, for showing; not compared. */
  occurredAt?: string;
}

/** BUD-4 (decision 0066): what a month review showed when it was last opened, to mark what changed since. */
export interface ReviewSnapshot {
  /** When it was opened, as an ISO time. */
  at: string;
  spent: number;
  income: number;
  /** Spending per category id. */
  categories: Record<string, number>;
  /** Each carry question's answer by category id: the amount carried (negative taken off), 0 left, null not answered. */
  carries: Record<string, number | null>;
  /** By transaction id. */
  entries: Record<string, SeenEntry>;
}

export type EntryChange =
  | { kind: 'new'; id: string; now: SeenEntry }
  | { kind: 'removed'; id: string; was: SeenEntry }
  | { kind: 'amount'; id: string; was: SeenEntry; now: SeenEntry }
  | { kind: 'moved'; id: string; was: SeenEntry; now: SeenEntry };

export interface Moved {
  was: number;
  now: number;
}

/** BUD-4 (decision 0066): what changed in a month review since it was last opened. */
export interface ReviewChanges {
  since: string;
  spent: Moved | null;
  income: Moved | null;
  categories: Record<string, Moved>;
  carries: Record<string, { was: number | null; now: number | null }>;
  entries: EntryChange[];
}

const moved = (was: number, now: number): Moved | null => (was === now ? null : { was, now });

/**
 * BUD-4 (decision 0066): compares a review with what it showed last time.
 * Null when nothing changed. Entries come newest first by kind: new, then
 * changed amounts, recategorised, removed.
 */
export function reviewChanges(before: ReviewSnapshot, after: ReviewSnapshot): ReviewChanges | null {
  const categories: Record<string, Moved> = {};
  for (const id of new Set([...Object.keys(before.categories), ...Object.keys(after.categories)])) {
    const m = moved(before.categories[id] ?? 0, after.categories[id] ?? 0);
    if (m) categories[id] = m;
  }
  const carries: ReviewChanges['carries'] = {};
  for (const id of new Set([...Object.keys(before.carries), ...Object.keys(after.carries)])) {
    const was = before.carries[id] ?? null;
    const now = after.carries[id] ?? null;
    // A question answered or added since is the user's own doing, not a change to point out.
    if (was !== null && now !== null && was !== now) carries[id] = { was, now };
  }
  const entries: EntryChange[] = [];
  for (const [id, now] of Object.entries(after.entries)) {
    const was = before.entries[id];
    if (!was) entries.push({ kind: 'new', id, now });
    else if (was.amount !== now.amount) entries.push({ kind: 'amount', id, was, now });
    else if (was.categoryId !== now.categoryId) entries.push({ kind: 'moved', id, was, now });
  }
  for (const [id, was] of Object.entries(before.entries)) if (!after.entries[id]) entries.push({ kind: 'removed', id, was });
  const order = { new: 0, amount: 1, moved: 2, removed: 3 } as const;
  entries.sort((a, b) => order[a.kind] - order[b.kind]);
  const result: ReviewChanges = {
    since: before.at,
    spent: moved(before.spent, after.spent),
    income: moved(before.income, after.income),
    categories,
    carries,
    entries,
  };
  const empty = !result.spent && !result.income && Object.keys(categories).length === 0 && Object.keys(carries).length === 0 && entries.length === 0;
  return empty ? null : result;
}
