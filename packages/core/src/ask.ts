// AI-2 (decision 0051): "Ask your money". A question becomes a query in a
// fixed shape, and the phone works out the answer from its own ledger. The
// phone reads simple questions itself ("how much on food last month"); AI is
// asked only for what is left ("since Diwali", "eating out"), and only ever
// returns a query in this shape. The numbers always come from here.

import { addMonths } from './budget';
import { findLineNames, lineWords, readLineAmount, shiftDays, stemWord, type LineContext } from './quick-line';
import type { DateKey } from './schedule';

export type AskFlow = 'out' | 'in';
export type AskMeasure = 'total' | 'count' | 'list' | 'average';
export type AskGroup = 'none' | 'category' | 'payee' | 'month' | 'account';

export interface AskQuery {
  /** Inclusive; null when the question names no start. */
  from: DateKey | null;
  /** Inclusive; null means today. */
  to: DateKey | null;
  /** Money spent, or money received. Transfers are never counted (BUD-1). */
  flow: AskFlow;
  /** A parent category also takes in its sub-categories. */
  categoryIds: string[];
  accountIds: string[];
  /** The user's people: entries that touch their account (shared, lent, paid for). */
  peopleIds: string[];
  /** An entry matches when its payee, note or category holds any of these. */
  words: string[];
  /** In the home currency's minor units, on the entry's size. */
  min: number | null;
  max: number | null;
  measure: AskMeasure;
  groupBy: AskGroup;
}

export interface AskContext extends LineContext {
  /** The home currency's decimals, to read "over 500" as minor units. */
  decimals: number;
}

export interface AskReading {
  query: AskQuery;
  /** Words the phone couldn't place: payee words, or something only AI can read ("diwali"). */
  rest: string[];
  /** The question names a date range. */
  dated: boolean;
}

export const EMPTY_QUERY: AskQuery = {
  from: null,
  to: null,
  flow: 'out',
  categoryIds: [],
  accountIds: [],
  peopleIds: [],
  words: [],
  min: null,
  max: null,
  measure: 'total',
  groupBy: 'none',
};

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const IN_WORDS = new Set(['earn', 'earned', 'earning', 'earnings', 'received', 'receive', 'got', 'income', 'credited', 'cashback']);
const COUNT_WORDS = new Set(['many', 'often', 'count', 'times', 'number']);
const AVERAGE_WORDS = new Set(['average', 'avg', 'usually', 'typically', 'typical', 'normally']);
const LIST_WORDS = new Set(['list', 'show', 'which', 'entries', 'transactions', 'payments']);
const GROUP_WORDS: Record<string, AskGroup> = {
  category: 'category', categories: 'category',
  shop: 'payee', shops: 'payee', place: 'payee', places: 'payee', payee: 'payee', payees: 'payee', merchant: 'payee', merchants: 'payee', store: 'payee', stores: 'payee',
  month: 'month', months: 'month', monthly: 'month',
  account: 'account', accounts: 'account', bank: 'account', banks: 'account',
};
const MIN_WORDS = ['over', 'above', 'more than', 'greater than', 'at least', 'bigger than', 'min', 'minimum'];
const MAX_WORDS = ['under', 'below', 'less than', 'at most', 'up to', 'upto', 'smaller than', 'max', 'maximum'];
/** Words that carry no meaning for the query once the rest is read. */
const FILLER = new Set([
  'how', 'much', 'many', 'what', 'whats', "what's", 'did', 'do', 'does', 'i', 'me', 'my', 'we', 'our', 'is', 'was', 'were', 'are', 'have', 'has', 'had', 'been',
  'spend', 'spent', 'spending', 'spends', 'pay', 'paid', 'paying', 'cost', 'costs', 'buy', 'bought', 'money', 'amount', 'total', 'in', 'on', 'at', 'to', 'for',
  'from', 'with', 'the', 'a', 'an', 'and', 'or', 'of', 'all', 'so', 'far', 'till', 'until', 'now', 'date', 'there', 'it', 'that', 'this', 'last', 'since', 'than',
  'by', 'per', 'each', 'every', 'my', 'via', 'using', 'card', 'account', 'acc', 'rs', 'inr', 'please', 'tell', 'give', 'show', 'list', 'which', 'where', 'when',
  'most', 'top', 'biggest', 'largest', 'often', 'times', 'count', 'number', 'average', 'avg', 'usually', 'typically', 'typical', 'normally', 'entries',
  'transactions', 'payments', 'expense', 'expenses', 'spends', 'go', 'went', 'order', 'ordered', 'get', 'got', 'earn', 'earned', 'received', 'receive', 'income',
  'past', 'previous', 'year', 'years', 'week', 'weeks', 'day', 'days', 'today', 'yesterday', 'ago', 'be', 'can', 'you', 'were', 'any', 'between', 'over', 'above',
  'under', 'below', 'less', 'more', 'least', 'up', 'upto', 'about', 'around',
]);

const endOfMonth = (month: string): DateKey => shiftDays(`${addMonths(month, 1)}-01`, -1);
const minDay = (a: DateKey, b: DateKey) => (a < b ? a : b);

/** "mar", "march" and "sept" name a month; "dmart" or "decathlon" don't. */
const monthIndex = (word: string): number => (word.length < 3 ? -1 : MONTH_NAMES.findIndex((m) => m.startsWith(word)));

const isYear = (w: string | undefined) => w !== undefined && /^20\d{2}$/.test(w);

/** Minor units from a typed amount, "2k" or "1,200.50", without floating point. */
function toMinor(text: string, decimals: number): number | null {
  const [whole, fraction = ''] = text.split('.');
  if (!/^\d+$/.test(whole ?? '') || fraction.length > decimals) return null;
  return Number(whole) * 10 ** decimals + (decimals > 0 ? Number(fraction.padEnd(decimals, '0')) : 0);
}

interface DateRead {
  from: DateKey | null;
  to: DateKey | null;
}

/**
 * Dates the phone can read: today, yesterday, this or last week, month and
 * year, the last N days, weeks or months, a month ("in March", "since Oct",
 * "nov 2025") and a year ("in 2025"). Marks the words it used.
 */
function readDates(words: readonly string[], taken: boolean[], today: DateKey): DateRead | null {
  const take = (...at: number[]) => at.forEach((i) => (taken[i] = true));
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    const prev = words[i - 1];
    if (w === 'today') return take(i), { from: today, to: today };
    if (w === 'yesterday') return take(i), { from: shiftDays(today, -1), to: shiftDays(today, -1) };
    if ((w === 'this' || w === 'last' || w === 'previous') && next && ['week', 'month', 'year'].includes(next)) {
      take(i, i + 1);
      const back = w === 'this' ? 0 : 1;
      if (next === 'week') {
        const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
        const monday = shiftDays(today, -sinceMonday - 7 * back);
        return { from: monday, to: back === 0 ? today : shiftDays(monday, 6) };
      }
      if (next === 'month') {
        const month = addMonths(today.slice(0, 7), -back);
        return { from: `${month}-01`, to: back === 0 ? today : endOfMonth(month) };
      }
      const year = Number(today.slice(0, 4)) - back;
      return { from: `${year}-01-01`, to: back === 0 ? today : `${year}-12-31` };
    }
    if ((w === 'last' || w === 'past') && next && /^\d{1,3}$/.test(next) && words[i + 2]) {
      const n = Number(next);
      const unit = stemWord(words[i + 2]!);
      if (n > 0 && ['day', 'week', 'month'].includes(unit)) {
        take(i, i + 1, i + 2);
        // "last 3 months" is this month and the two before it, so a monthly average has whole months.
        if (unit === 'month') return { from: `${addMonths(today.slice(0, 7), -(n - 1))}-01`, to: today };
        return { from: shiftDays(today, -(unit === 'week' ? 7 * n : n) + 1), to: today };
      }
    }
    const m = monthIndex(w);
    // "may" is a month only after "in", "since" and the like, or before a year.
    if (m >= 0 && (w !== 'may' || ['in', 'since', 'from', 'for', 'during'].includes(prev ?? '') || isYear(next))) {
      let year = Number(today.slice(0, 4));
      const yearGiven = isYear(next);
      if (yearGiven) year = Number(next);
      else if (m + 1 > Number(today.slice(5, 7))) year -= 1;
      const month = `${year}-${String(m + 1).padStart(2, '0')}`;
      if (`${month}-01` > today) continue;
      take(i);
      if (yearGiven) take(i + 1);
      if (prev === 'since' || prev === 'from') return take(i - 1), { from: `${month}-01`, to: today };
      return { from: `${month}-01`, to: minDay(endOfMonth(month), today) };
    }
    if (isYear(w) && (prev === 'in' || prev === 'since' || prev === 'for' || prev === 'during')) {
      if (`${w}-01-01` > today) continue;
      take(i);
      if (prev === 'since') return take(i - 1), { from: `${w}-01-01`, to: today };
      return { from: `${w}-01-01`, to: minDay(`${w}-12-31`, today) };
    }
    if (prev === 'since' && WEEKDAYS.includes(w)) {
      const back = (new Date(`${today}T00:00:00Z`).getUTCDay() - WEEKDAYS.indexOf(w) + 7) % 7;
      take(i - 1, i);
      return { from: shiftDays(today, -back), to: today };
    }
  }
  return null;
}

/** "over 500", "under 2k", "between 100 and 300", in minor units. Marks the words it used. */
function readRange(words: readonly string[], taken: boolean[], decimals: number): Pick<AskQuery, 'min' | 'max'> {
  const range: Pick<AskQuery, 'min' | 'max'> = { min: null, max: null };
  const amountAt = (i: number) => {
    const text = words[i] !== undefined && !taken[i] ? readLineAmount(words[i]!) : null;
    return text === null ? null : toMinor(text, decimals);
  };
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 'between') {
      const low = amountAt(i + 1);
      const high = words[i + 2] === 'and' ? amountAt(i + 3) : null;
      if (low !== null && high !== null) {
        range.min = Math.min(low, high);
        range.max = Math.max(low, high);
        [i, i + 1, i + 2, i + 3].forEach((j) => (taken[j] = true));
      }
      continue;
    }
    for (const [list, side] of [[MIN_WORDS, 'min'], [MAX_WORDS, 'max']] as const) {
      for (const phrase of list) {
        const parts = phrase.split(' ');
        if (!parts.every((p, j) => words[i + j] === p)) continue;
        const amount = amountAt(i + parts.length);
        if (amount === null) continue;
        range[side] = amount;
        for (let j = 0; j <= parts.length; j++) taken[i + j] = true;
      }
    }
  }
  return range;
}

/**
 * The phone's own reading of a question, with no AI: dates, people, accounts,
 * categories, money in or out, an amount range, and what to work out. Words
 * it couldn't place are left in `rest`; with AI off they are searched for in
 * payees, so "how much on swiggy" still works.
 */
export function readQuestion(question: string, ctx: AskContext): AskReading {
  const words = lineWords(question).map((w) => w.replace(/'s$/, ''));
  const taken = words.map(() => false);
  const query: AskQuery = { ...EMPTY_QUERY, categoryIds: [], accountIds: [], peopleIds: [], words: [] };

  const dates = readDates(words, taken, ctx.today);
  if (dates) Object.assign(query, dates);
  Object.assign(query, readRange(words, taken, ctx.decimals));

  query.peopleIds = [...new Set(findLineNames(words, ctx.people, taken).map((m) => m.id))];
  query.accountIds = [...new Set(findLineNames(words, ctx.accounts, taken).map((m) => m.id))];
  query.categoryIds = [...new Set(findLineNames(words, ctx.categories, taken).map((m) => m.id))];

  const free = words.filter((_, i) => !taken[i]);
  if (free.some((w) => IN_WORDS.has(w))) query.flow = 'in';
  else if (query.categoryIds.length > 0 && query.categoryIds.every((id) => ctx.categories.find((c) => c.id === id)?.flow === 'income')) query.flow = 'in';

  const has = (set: Set<string>) => free.some((w) => set.has(w));
  if (has(AVERAGE_WORDS)) query.measure = 'average';
  else if (has(COUNT_WORDS) && (free.includes('many') || free.includes('often') || !free.includes('much'))) query.measure = 'count';
  else if (has(LIST_WORDS) && !free.includes('much')) query.measure = 'list';

  words.forEach((w, i) => {
    if (taken[i]) return;
    const group = GROUP_WORDS[w];
    const before = words[i - 1];
    if (group && (before === 'by' || before === 'per' || before === 'each' || before === 'every' || before === 'which' || before === 'top' || w === 'monthly')) {
      // "average per month" is the average itself, not a list of months.
      if (!(group === 'month' && query.measure === 'average')) query.groupBy = group;
    }
  });
  if (query.groupBy === 'none' && free.includes('where') && (free.includes('most') || free.includes('much'))) query.groupBy = 'payee';

  const rest = words.filter((w, i) => !taken[i] && !FILLER.has(w) && !IN_WORDS.has(w) && !GROUP_WORDS[w] && !/^\d+$/.test(w) && readLineAmount(w) === null);
  return { query, rest: [...new Set(rest)], dated: dates !== null };
}

/** When a question names no dates, the last 12 months up to today. */
export function askRange(query: Pick<AskQuery, 'from' | 'to'>, today: DateKey): { from: DateKey; to: DateKey } {
  const to = query.to !== null && query.to < today ? query.to : today;
  const from = query.from ?? `${addMonths(today.slice(0, 7), -11)}-01`;
  return { from: from <= to ? from : to, to };
}

/** One entry as the answer needs it; amounts in the home currency. */
export interface AskItem {
  id: string;
  day: DateKey;
  kind: string;
  /** The entry's own-account amount in home minor units: a spend is negative. Null while its rate isn't known. Sets the entry's size. */
  home: number | null;
  /**
   * Decision 0063: the flow the entry counts in, from its category postings,
   * as Budgets and Home count it: out for a spending category (a refund too),
   * in for an income category; null for transfers, loans and money moved.
   */
  flow: AskFlow | null;
  /** What the entry counts in that flow, home minor units: spent (a refund negative) or earned. Null while its rate isn't known. */
  counted: number | null;
  categoryId: string | null;
  categoryParentId: string | null;
  categoryName: string;
  /** Money moved to investments or cash isn't spending (BUD-1). */
  spending: boolean;
  /** Every account the entry posts to: own accounts, and people's. */
  accountIds: readonly string[];
  /** The user's own account the money left or reached, for grouping. */
  ownAccountId: string | null;
  payee: string;
  note: string;
}

/** An entry's amount in the asked flow, or null when it doesn't count: refunds lower a spend. */
function flowValue(item: AskItem, flow: AskFlow): number | null {
  return item.flow === flow && item.spending ? item.counted : null;
}

/** Whether an entry passes the query, its amount aside. */
export function askMatches(item: AskItem, query: AskQuery, today: DateKey): boolean {
  const { from, to } = askRange(query, today);
  if (item.day < from || item.day > to) return false;
  if (item.flow !== query.flow) return false;
  if (!item.spending) return false;
  if (query.categoryIds.length > 0) {
    const ids = new Set(query.categoryIds);
    if (!(item.categoryId && ids.has(item.categoryId)) && !(item.categoryParentId && ids.has(item.categoryParentId))) return false;
  }
  if (query.accountIds.length > 0 && !item.accountIds.some((id) => query.accountIds.includes(id))) return false;
  if (query.peopleIds.length > 0 && !item.accountIds.some((id) => query.peopleIds.includes(id))) return false;
  if (query.words.length > 0) {
    const text = `${item.payee} ${item.note} ${item.categoryName}`.toLowerCase();
    if (!query.words.some((w) => text.includes(w.toLowerCase()))) return false;
  }
  const size = item.home === null ? null : Math.abs(item.home);
  if (query.min !== null && size !== null && size < query.min) return false;
  if (query.max !== null && size !== null && size > query.max) return false;
  return true;
}

export interface AskGroupRow {
  key: string;
  /** A category or account id, a month ("2026-11") or the payee as first written. */
  label: string;
  value: number;
  count: number;
  ids: string[];
}

export interface AskAnswer {
  /** Total in the flow, home minor units. */
  value: number;
  count: number;
  /** Whole or part months the dates cover, for the monthly average. */
  months: number;
  /** value / months, rounded to a whole minor unit. */
  average: number;
  /** Entries left out while their exchange rate is unknown. */
  unpriced: number;
  /** Biggest first; months in order. Empty when not grouped. */
  groups: AskGroupRow[];
  /** Every entry behind the answer, as given (newest first if so given). */
  ids: string[];
}

const payeeKey = (payee: string) => payee.trim().toLowerCase().replace(/\s+/g, ' ');

/** Works the answer out on the phone: the model never sees an entry or an amount. */
export function answerAsk(items: readonly AskItem[], query: AskQuery, today: DateKey): AskAnswer {
  const { from, to } = askRange(query, today);
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  const answer: AskAnswer = { value: 0, count: 0, months, average: 0, unpriced: 0, groups: [], ids: [] };
  const groups = new Map<string, AskGroupRow>();
  for (const item of items) {
    if (!askMatches(item, query, today)) continue;
    const value = flowValue(item, query.flow);
    answer.ids.push(item.id);
    answer.count += 1;
    // An entry whose rate isn't known stays behind the figures, adding nothing until it is.
    if (value === null) answer.unpriced += 1;
    else answer.value += value;
    if (query.groupBy === 'none') continue;
    const key =
      query.groupBy === 'category'
        ? (item.categoryParentId ?? item.categoryId ?? '')
        : query.groupBy === 'month'
          ? item.day.slice(0, 7)
          : query.groupBy === 'account'
            ? (item.ownAccountId ?? '')
            : payeeKey(item.payee);
    const label = query.groupBy === 'payee' ? item.payee.trim() : key;
    const group = groups.get(key) ?? { key, label, value: 0, count: 0, ids: [] };
    group.value += value ?? 0;
    group.count += 1;
    group.ids.push(item.id);
    groups.set(key, group);
  }
  answer.average = Math.round(answer.value / Math.max(1, months));
  answer.groups = [...groups.values()].sort((a, b) => (query.groupBy === 'month' ? a.key.localeCompare(b.key) : b.value - a.value || a.label.localeCompare(b.label)));
  return answer;
}
