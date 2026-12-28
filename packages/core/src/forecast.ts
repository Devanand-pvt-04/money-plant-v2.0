// HOME-6 (decision 0059): safe to spend until the next income day, and
// "Can I afford it?". Everything here is plain sums over amounts the phone
// already has: balances from postings, recurring payments, card bills,
// budgets and past spending. No model ever makes one of these numbers.

import { paise, type Paise } from './money';
import { lineWords, readLineAmount } from './quick-line';
import { addDays, addMonthsToDate, daysBetween, nextOccurrence, startOfDate, type Cadence, type DateKey } from './schedule';

// ---------------------------------------------------------------------------
// The next income day

/** A credit into a spending account, for spotting a salary. */
export interface IncomeCredit {
  date: DateKey;
  amount: Paise;
  /** Who paid it, as the bank wrote it; empty when unknown. */
  payer: string;
}

export interface IncomeGuess {
  /** Day of the month it usually comes, 1 to 31. */
  day: number;
  /** The usual amount (the median). */
  amount: Paise;
  payer: string;
  /** How many of the months looked at had it. */
  months: number;
}

/** How far back a salary is looked for: three months and a margin. */
export const INCOME_LOOKBACK_DAYS = 100;
/** A month's credit counts as the same income when within this share of the usual amount. */
const INCOME_AMOUNT_SPREAD = 0.3;
/** ...and within this many days of the usual day. */
const INCOME_DAY_SPREAD = 5;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

const payerKey = (payer: string): string =>
  payer
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();

/**
 * A salary-like income: credits from the same payer in at least two of the
 * last three months, of about the same amount on about the same day. When
 * several payers look like that, the largest wins. Null when nothing does;
 * the user can always set the day themselves.
 */
export function detectIncome(credits: readonly IncomeCredit[], today: DateKey): IncomeGuess | null {
  const since = addDays(today, -INCOME_LOOKBACK_DAYS);
  const groups = new Map<string, IncomeCredit[]>();
  for (const c of credits) {
    const key = payerKey(c.payer);
    if (!key || c.amount <= 0 || c.date < since || c.date > today) continue;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  let best: IncomeGuess | null = null;
  for (const list of groups.values()) {
    // The largest credit of each month stands for that month.
    const byMonth = new Map<string, IncomeCredit>();
    for (const c of list) {
      const month = c.date.slice(0, 7);
      const held = byMonth.get(month);
      if (!held || c.amount > held.amount) byMonth.set(month, c);
    }
    const monthly = [...byMonth.values()];
    if (monthly.length < 2) continue;
    const amount = median(monthly.map((c) => c.amount));
    const days = monthly.map((c) => Number(c.date.slice(8, 10)));
    // A salary on the 30th one month and the 1st the next is the same day: count early days after late ones.
    const wraps = days.some((d) => d >= 25) && days.some((d) => d <= 5);
    const shifted = days.map((d) => (wraps && d <= 5 ? d + 30 : d));
    const usual = median(shifted);
    const alike = monthly.filter(
      (c, i) => Math.abs(c.amount - amount) <= amount * INCOME_AMOUNT_SPREAD && Math.abs(shifted[i]! - usual) <= INCOME_DAY_SPREAD,
    );
    if (alike.length < 2) continue;
    const day = usual > 31 ? usual - 30 : Math.min(usual, 31);
    const guess: IncomeGuess = { day, amount: paise(amount), payer: monthly[0]!.payer, months: alike.length };
    if (!best || guess.amount > best.amount) best = guess;
  }
  return best;
}

/** The first date after `today` that falls on `day` of its month (the month's last day when shorter). */
export function nextIncomeDay(today: DateKey, day: number): DateKey {
  const start = startOfDate(today);
  for (let add = 0; add <= 1; add++) {
    const year = start.getFullYear();
    const month = start.getMonth() + add;
    const last = new Date(year, month + 1, 0).getDate();
    const on = new Date(year, month, Math.min(day, last));
    const key = `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-${String(on.getDate()).padStart(2, '0')}`;
    if (key > today) return key;
  }
  return addMonthsToDate(today, 1);
}

/** The date on `day` of the month `add` months from `today`'s (the month's last day when shorter). */
function onDay(today: DateKey, day: number, add: number): DateKey {
  const start = startOfDate(today);
  const year = start.getFullYear();
  const month = start.getMonth() + add;
  const last = new Date(year, month + 1, 0).getDate();
  const on = new Date(year, month, Math.min(day, last));
  return `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-${String(on.getDate()).padStart(2, '0')}`;
}

export interface IncomeDue {
  /** The day the forecast runs to. */
  date: DateKey;
  /** The usual day has passed and the income hasn't come yet. */
  late: boolean;
}

/**
 * HOME-6 (decision 0063): when the next income arrives. A salary paid a few
 * days early already sits in the balance, so the forecast runs to the
 * income after it; one that is a few days late is still to come, so the
 * forecast runs to the end of its usual spread instead of a whole month.
 * Without a usual amount there is nothing to recognise it by, and the
 * calendar day is used as before.
 */
export function incomeDue(today: DateKey, day: number, amount: Paise | null, credits: readonly IncomeCredit[]): IncomeDue {
  const next = nextIncomeDay(today, day);
  if (amount === null || amount <= 0) return { date: next, late: false };
  const looksLike = (from: DateKey, to: DateKey) => credits.some((c) => c.date >= from && c.date <= to && c.amount >= amount * (1 - INCOME_AMOUNT_SPREAD));
  const previous = onDay(next, day, -1);
  const pastDue = daysBetween(previous, today);
  if (pastDue >= 0 && pastDue <= INCOME_DAY_SPREAD && !looksLike(addDays(previous, -INCOME_DAY_SPREAD), today)) {
    const end = addDays(previous, INCOME_DAY_SPREAD);
    return { date: end > today ? end : addDays(today, 1), late: true };
  }
  // Paid early: the next income is already in, so count to the one after it.
  if (daysBetween(today, next) <= INCOME_DAY_SPREAD && looksLike(addDays(next, -INCOME_DAY_SPREAD), today)) return { date: onDay(next, day, 1), late: false };
  return { date: next, late: false };
}

/** The first day of the month after `today`'s. */
export function nextMonthStart(today: DateKey): DateKey {
  const start = startOfDate(today);
  const on = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  return `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-01`;
}

// ---------------------------------------------------------------------------
// What is due

/**
 * The dates a recurring payment falls on from `from` up to (not including)
 * `until`. A payment whose due date has passed unpaid counts on `from`.
 */
export function occurrencesBetween(item: { nextDue: DateKey; cadence: Cadence; anchorDay: number | null }, from: DateKey, until: DateKey): DateKey[] {
  const dates: DateKey[] = [];
  let on = item.nextDue;
  if (on < from) {
    dates.push(from);
    on = nextOccurrence(on, item.cadence, item.anchorDay);
    while (on < from) on = nextOccurrence(on, item.cadence, item.anchorDay);
  }
  for (let guard = 0; on < until && guard < 400; guard++) {
    dates.push(on);
    on = nextOccurrence(on, item.cadence, item.anchorDay);
  }
  return dates.filter((d) => d < until);
}

export type ForecastKind = 'bill' | 'card' | 'income' | 'purchase';

export interface ForecastItem {
  date: DateKey;
  /** Always positive; income adds, the rest take away. */
  amount: Paise;
  title: string;
  kind: ForecastKind;
}

// ---------------------------------------------------------------------------
// The forecast

export interface ForecastInput {
  today: DateKey;
  /** The day the forecast runs up to, not included: the next income day. */
  until: DateKey;
  /** Money in the spending accounts now. */
  start: Paise;
  items: readonly ForecastItem[];
  /**
   * Spending still planned this month: what is left in the budgets after the
   * bills that count against them. Null with no budgets, when `dailySpend`
   * covers every day.
   */
  budgetLeft: Paise | null;
  /** First day of next month: from here on, spending is `dailySpend` a day. */
  monthEnd: DateKey;
  /** Usual everyday spending a day, bills left out. */
  dailySpend: Paise;
}

export interface ForecastDay {
  date: DateKey;
  /** Money left at the end of the day. */
  balance: Paise;
  items: ForecastItem[];
}

export interface Forecast {
  days: ForecastDay[];
  /** The lowest the money gets before the income day, never below 0: what can be spent now without running short. */
  safe: Paise;
  /** `safe` spread over the days left. */
  perDay: Paise;
  /** What the forecast counted, for "how we worked it out". */
  spend: Paise;
  bills: Paise;
  income: Paise;
  lowest: ForecastDay;
  /** The first day the money runs out, or null. */
  shortOn: DateKey | null;
}

/** Splits `total` over `count` whole days, the remainder on the first days, so the parts add up exactly. */
function spread(total: number, count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const extra = total - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}

/** HOME-6: the money in the spending accounts at the end of each day up to the income day. */
export function buildForecast(input: ForecastInput): Forecast {
  const length = Math.max(1, daysBetween(input.today, input.until));
  const inMonth = Math.max(0, Math.min(length, daysBetween(input.today, input.monthEnd)));
  const monthDays = Math.max(1, daysBetween(input.today, input.monthEnd));
  // The month's planned spending spreads over all its days left; only the days in the forecast count.
  const planned = input.budgetLeft === null ? null : spread(Math.max(0, input.budgetLeft), monthDays);
  let balance: number = input.start;
  let spend = 0;
  let bills = 0;
  let income = 0;
  const days: ForecastDay[] = [];
  for (let i = 0; i < length; i++) {
    const date = addDays(input.today, i);
    const daySpend = planned !== null && i < inMonth ? planned[i]! : input.dailySpend;
    const items = input.items.filter((it) => it.date === date || (i === 0 && it.date < date));
    let change = -daySpend;
    for (const it of items) {
      if (it.kind === 'income') {
        change += it.amount;
        income += it.amount;
      } else {
        change -= it.amount;
        bills += it.amount;
      }
    }
    spend += daySpend;
    balance += change;
    days.push({ date, balance: paise(balance), items });
  }
  const lowest = days.reduce((low, d) => (d.balance < low.balance ? d : low), days[0]!);
  const safe = paise(Math.max(0, lowest.balance));
  return {
    days,
    safe,
    perDay: paise(Math.floor(safe / length)),
    spend: paise(spend),
    bills: paise(bills),
    income: paise(income),
    lowest,
    shortOn: days.find((d) => d.balance < 0)?.date ?? null,
  };
}

// ---------------------------------------------------------------------------
// Can I afford it?

export interface Purchase {
  amount: Paise;
  /** When it is bought. */
  date: DateKey;
  /** 1 for one go; more for equal monthly parts, the first on `date`. */
  parts: number;
  /** On a card: the day its bill is paid, when the money really leaves. */
  paidOn?: DateKey | null;
  title?: string;
}

/** The payments a purchase makes, each part a month apart; the parts add up to the amount exactly. */
export function purchaseItems(p: Purchase): ForecastItem[] {
  const parts = Math.max(1, Math.min(60, Math.floor(p.parts)));
  const first = p.paidOn && p.paidOn > p.date ? p.paidOn : p.date;
  const title = p.title ?? 'This purchase';
  return spread(p.amount, parts).map((amount, i) => ({
    date: addMonthsToDate(first, i),
    amount: paise(amount),
    title: parts > 1 ? `${title}, part ${i + 1} of ${parts}` : title,
    kind: 'purchase' as const,
  }));
}

export type AffordVerdict =
  | { kind: 'comfortable'; left: Paise }
  /** Less than a week of usual spending left at the lowest point. */
  | { kind: 'tight'; left: Paise }
  | { kind: 'short'; on: DateKey; by: Paise };

/** Days of usual spending below which "yes" becomes "tight". */
export const TIGHT_DAYS = 7;

export function affordVerdict(after: Forecast, dailySpend: Paise): AffordVerdict {
  if (after.shortOn) return { kind: 'short', on: after.shortOn, by: paise(-after.lowest.balance) };
  return after.lowest.balance < dailySpend * TIGHT_DAYS ? { kind: 'tight', left: after.safe } : { kind: 'comfortable', left: after.safe };
}

// ---------------------------------------------------------------------------
// Reading "can I afford a 24k phone next week" on the phone

const AFFORD = /\bafford\b|\bcan i buy\b/i;

/** Whether a question or typed line asks if something can be afforded. */
export const isAffordQuestion = (text: string): boolean => AFFORD.test(text);

export interface AffordReading {
  /** The amount as typed, a plain decimal ("24000"), or null. */
  amountText: string | null;
  date: DateKey | null;
  /** Monthly parts ("in 3 parts", "6 month EMI"), or null for one go. */
  parts: number | null;
  /** "on card", "credit card". */
  card: boolean;
  /** What it is, from the words left ("phone"), for the title. */
  what: string;
  /** Whether words are left that the phone couldn't place: then AI may help. */
  unread: boolean;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNITS: Record<string, 'day' | 'week' | 'month'> = { day: 'day', days: 'day', week: 'week', weeks: 'week', month: 'month', months: 'month', mo: 'month' };
const PART_WORDS = new Set(['part', 'parts', 'emi', 'emis', 'instalment', 'instalments', 'installment', 'installments']);
const FILLER = new Set([
  'can', 'i', 'afford', 'buy', 'get', 'should', 'a', 'an', 'the', 'new', 'my', 'me', 'to', 'for', 'of', 'on', 'in', 'at', 'by', 'this', 'it',
  'worth', 'rs', 'inr', 'card', 'credit', 'cost', 'costs', 'costing', 'pay', 'paying', 'and', 'or', 'with', 'no', 'over', 'next', 'coming', 'come',
  'today', 'tomorrow', 'now', 'week', 'weeks', 'month', 'months', 'day', 'days', 'mo', 'from', 'around', 'about', 'if', 'do', 'go', 'one',
]);
const ORDINAL = /^(\d{1,2})(st|nd|rd|th)$/;

function onDayOfMonth(today: DateKey, day: number, monthIndex: number | null): DateKey | null {
  if (day < 1 || day > 31) return null;
  const start = startOfDate(today);
  for (let add = 0; add <= 12; add++) {
    const year = start.getFullYear();
    const month = monthIndex === null ? start.getMonth() + add : monthIndex + 12 * add;
    const on = new Date(year, month, day);
    if (on.getDate() !== day) continue;
    const key = `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (key >= today) return key;
  }
  return null;
}

/**
 * The phone's own reading of an afford question, without AI: the amount (the
 * largest number that isn't a count of days or parts), simple dates (today,
 * tomorrow, next week, next month, in 3 days, on Friday, on the 5th, 5 Jan),
 * monthly parts and whether it goes on a card.
 */
export function readAfford(text: string, today: DateKey): AffordReading {
  const words = lineWords(text);
  const used = words.map(() => false);
  let date: DateKey | null = null;
  let parts: number | null = null;
  const card = words.includes('card');

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    const n = /^\d{1,3}$/.test(w) ? Number(w) : null;
    if (n !== null && next !== undefined && PART_WORDS.has(next)) {
      parts = n;
      used[i] = used[i + 1] = true;
    } else if (n !== null && next !== undefined && UNITS[next] === 'month' && (words[i + 2] === 'emi' || words[i - 1] === 'over' || words[i - 2] === 'emi')) {
      parts = n;
      used[i] = used[i + 1] = true;
      if (words[i + 2] === 'emi') used[i + 2] = true;
    } else if (w === 'in' && n === null && next && /^\d{1,3}$/.test(next) && UNITS[words[i + 2] ?? '']) {
      const count = Number(next);
      const unit = UNITS[words[i + 2]!]!;
      date ??= unit === 'day' ? addDays(today, count) : unit === 'week' ? addDays(today, 7 * count) : addMonthsToDate(today, count);
      used[i + 1] = used[i + 2] = true;
    } else if (w === 'today' || w === 'now') date ??= today;
    else if (w === 'tomorrow') date ??= addDays(today, 1);
    else if ((w === 'next' || w === 'coming') && next && UNITS[next]) {
      const unit = UNITS[next]!;
      date ??= unit === 'day' ? addDays(today, 1) : unit === 'week' ? addDays(today, 7) : nextMonthStart(today);
      used[i + 1] = true;
    } else if (WEEKDAYS.includes(w)) {
      const ahead = (WEEKDAYS.indexOf(w) - startOfDate(today).getDay() + 7) % 7 || 7;
      date ??= addDays(today, ahead);
      used[i] = true;
    } else if (ORDINAL.test(w) || (n !== null && n <= 31 && next !== undefined && MONTHS.includes(next.slice(0, 3)))) {
      const day = Number((ORDINAL.exec(w) ?? [w, w])[1]);
      const monthWord = next !== undefined && MONTHS.includes(next.slice(0, 3)) ? next : words[i - 1] !== undefined && MONTHS.includes(words[i - 1]!.slice(0, 3)) ? words[i - 1]! : null;
      const found = onDayOfMonth(today, day, monthWord === null ? null : MONTHS.indexOf(monthWord.slice(0, 3)));
      if (found) {
        date ??= found;
        used[i] = true;
        if (monthWord !== null) used[monthWord === next ? i + 1 : i - 1] = true;
      }
    } else if (MONTHS.includes(w.slice(0, 3)) && /^[a-z]+$/.test(w) && (w.length === 3 || 'january february march april may june july august september october november december'.includes(w))) {
      // "in March": the 1st of that month, this year or next.
      const prev = words[i - 1];
      const day = next && /^\d{1,2}$/.test(next) ? Number(next) : 1;
      const found = onDayOfMonth(today, day, MONTHS.indexOf(w.slice(0, 3)));
      if (found && (prev === 'in' || prev === 'by' || prev === 'on' || (next && /^\d{1,2}$/.test(next)))) {
        date ??= found;
        used[i] = true;
        if (next && /^\d{1,2}$/.test(next)) used[i + 1] = true;
      }
    }
  }

  // The amount: the largest number left, so "24k phone in 3 parts" is 24,000.
  let amountText: string | null = null;
  words.forEach((w, i) => {
    if (used[i]) return;
    const amount = readLineAmount(w);
    if (amount === null || Number(amount) <= 0) return;
    used[i] = true;
    if (amountText === null || Number(amount) > Number(amountText)) amountText = amount;
  });

  const left = words.filter((w, i) => !used[i] && !FILLER.has(w) && !PART_WORDS.has(w) && !WEEKDAYS.includes(w));
  return {
    amountText,
    date,
    parts: parts !== null && parts >= 2 && parts <= 60 ? parts : null,
    card,
    what: left.join(' ').slice(0, 40),
    unread: amountText === null || left.length > 2,
  };
}
