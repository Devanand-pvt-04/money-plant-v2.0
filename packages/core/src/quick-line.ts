// AI-1 (decision 0051): reading a typed line like "450 lunch with Gobal,
// split half, HDFC card" on the phone, without AI. What the phone reads here
// always wins; AI is asked only for what is left, and only with the names of
// the user's people and accounts swapped for placeholders (P1, A1).

import type { DateKey } from './schedule';

export interface LineName {
  id: string;
  name: string;
}

export interface LineCategory extends LineName {
  /** "Food > Lunch" categories also answer to their own name, "lunch". */
  flow: 'expense' | 'moved' | 'income';
}

export interface LineContext {
  accounts: readonly LineName[];
  people: readonly LineName[];
  categories: readonly LineCategory[];
  today: DateKey;
}

export interface LineDraft {
  /** The amount as a plain decimal ("1200.50"), never a float. */
  amountText: string | null;
  direction: 'debit' | 'credit' | null;
  date: DateKey | null;
  accountId: string | null;
  categoryId: string | null;
  /** People named with the payment ("with Gobal"). */
  peopleIds: string[];
  /** Someone else paid ("Gobal paid", "paid by Gobal"), decision 0040. */
  paidById: string | null;
  /** "split", "split half", "shared": split with the people named. */
  split: boolean;
  /** The words the phone couldn't place, in order: the note, and what AI is asked about. */
  rest: string;
}

const CREDIT_WORDS = new Set(['got', 'received', 'receive', 'salary', 'refund', 'refunded', 'credited', 'earned', 'income', 'cashback']);
const SPLIT_WORDS = new Set(['split', 'half', 'shared', 'share', 'halves']);
const FILLER = new Set([
  'with', 'for', 'on', 'at', 'to', 'from', 'by', 'paid', 'pay', 'spent', 'spend', 'bought', 'the', 'a', 'an', 'my', 'me', 'i', 'rs', 'inr',
  'card', 'account', 'acc', 'ac', 'via', 'using', 'and', 'of', 'in', 'today', 'yesterday', 'day', 'before', 'last', 'it',
]);
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const AMOUNT = /^(?:rs\.?|inr|₹)?(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,2}))?(k)?\/?-?$/i;

/** Lower-case words; amounts keep their commas and points. */
export function lineWords(line: string): string[] {
  return line
    .replace(/₹\s*/g, '₹')
    .split(/[\s;:!?()"]+/)
    .map((w) => w.replace(/^[,.]+|[,.]+$/g, '').toLowerCase())
    .filter(Boolean);
}

function readAmount(word: string): string | null {
  const m = AMOUNT.exec(word);
  if (!m) return null;
  const whole = m[1]!.replace(/,/g, '');
  if (m[3]) return m[2] ? null : String(Number(whole) * 1000);
  return m[2] ? `${whole}.${m[2]}` : whole;
}

/** "groceries" and "grocery", "snacks" and "snack" read the same. */
const stem = (word: string) => (word.length > 4 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);

interface Match {
  id: string;
  start: number;
  length: number;
}

/**
 * Finds names in the words: a whole name ("hdfc savings"), or a name's first
 * word when no other name starts the same way ("hdfc", "gobal"). Longest first.
 */
function findNames(words: readonly string[], names: readonly LineName[], taken: boolean[]): Match[] {
  const forms: { id: string; words: string[] }[] = [];
  const firstCount = new Map<string, number>();
  for (const n of names) {
    const ws = lineWords(n.name);
    if (ws.length === 0) continue;
    forms.push({ id: n.id, words: ws });
    firstCount.set(ws[0]!, (firstCount.get(ws[0]!) ?? 0) + 1);
  }
  for (const n of names) {
    const ws = lineWords(n.name);
    if (ws.length > 1 && ws[0]!.length >= 3 && firstCount.get(ws[0]!) === 1) forms.push({ id: n.id, words: [ws[0]!] });
  }
  forms.sort((a, b) => b.words.length - a.words.length);
  const found: Match[] = [];
  for (const form of forms) {
    for (let i = 0; i + form.words.length <= words.length; i++) {
      if (form.words.some((w, j) => taken[i + j] || stem(words[i + j]!) !== stem(w))) continue;
      for (let j = 0; j < form.words.length; j++) taken[i + j] = true;
      found.push({ id: form.id, start: i, length: form.words.length });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function shiftDays(day: DateKey, days: number): DateKey {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The phone's own reading of a typed line. Anything it can't place is left in `rest`. */
export function readLine(line: string, ctx: LineContext): LineDraft {
  const words = lineWords(line);
  const taken = words.map(() => false);
  const draft: LineDraft = { amountText: null, direction: null, date: null, accountId: null, categoryId: null, peopleIds: [], paidById: null, split: false, rest: '' };

  words.forEach((w, i) => {
    if (draft.amountText === null) {
      const amount = readAmount(w);
      if (amount !== null && Number(amount) > 0) {
        draft.amountText = amount;
        taken[i] = true;
      }
    }
  });

  // Dates: today, yesterday, day before yesterday, or a weekday (the latest one, today included).
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w === 'today') draft.date ??= ctx.today;
    else if (w === 'yesterday') draft.date ??= words[i - 1] === 'before' && words[i - 2] === 'day' ? shiftDays(ctx.today, -2) : shiftDays(ctx.today, -1);
    else if (WEEKDAYS.includes(w)) {
      const back = (new Date(`${ctx.today}T00:00:00Z`).getUTCDay() - WEEKDAYS.indexOf(w) + 7) % 7;
      draft.date ??= shiftDays(ctx.today, -back);
      taken[i] = true;
    }
  }

  for (const m of findNames(words, ctx.people, taken)) {
    const before = words[m.start - 1];
    const after = words[m.start + m.length];
    if ((after === 'paid' && words[m.start + m.length + 1] !== 'me') || (before === 'by' && words[m.start - 2] === 'paid')) draft.paidById ??= m.id;
    else if (!draft.peopleIds.includes(m.id)) draft.peopleIds.push(m.id);
  }
  draft.accountId = findNames(words, ctx.accounts, taken)[0]?.id ?? null;
  draft.categoryId = findNames(words, ctx.categories, taken)[0]?.id ?? null;

  words.forEach((w, i) => {
    if (taken[i]) return;
    if (CREDIT_WORDS.has(w) || (w === 'paid' && words[i + 1] === 'me')) draft.direction = 'credit';
    if (SPLIT_WORDS.has(w)) draft.split = true;
  });
  if (draft.direction === null && draft.categoryId) {
    const flow = ctx.categories.find((c) => c.id === draft.categoryId)?.flow;
    draft.direction = flow === 'income' ? 'credit' : 'debit';
  }
  draft.rest = words.filter((w, i) => !taken[i] && !FILLER.has(w) && !SPLIT_WORDS.has(w) && !CREDIT_WORDS.has(w) && readAmount(w) === null).join(' ');
  return draft;
}

/** Whether AI could add anything: no amount was found, or words are left and no category. */
export const needsAi = (draft: LineDraft): boolean => draft.amountText === null || (draft.categoryId === null && draft.rest.length > 0);

export interface MaskedLine {
  text: string;
  /** Placeholder to id: P1 for people, A1 for accounts. */
  people: Map<string, string>;
  accounts: Map<string, string>;
}

/**
 * The line as AI may see it: the user's people and accounts become P1, P2,
 * A1, and long digit runs are dropped. Other words the user typed stay.
 */
export function maskLine(line: string, ctx: Pick<LineContext, 'accounts' | 'people'>): MaskedLine {
  const words = lineWords(line);
  const taken = words.map(() => false);
  const people = new Map<string, string>();
  const accounts = new Map<string, string>();
  const out: (string | null)[] = [...words];
  const place = (matches: Match[], prefix: string, map: Map<string, string>) => {
    for (const m of matches) {
      const token = [...map].find(([, id]) => id === m.id)?.[0] ?? `${prefix}${map.size + 1}`;
      map.set(token, m.id);
      out[m.start] = token;
      for (let j = 1; j < m.length; j++) out[m.start + j] = null;
    }
  };
  place(findNames(words, ctx.people, taken), 'P', people);
  place(findNames(words, ctx.accounts, taken), 'A', accounts);
  const text = out
    .filter((w): w is string => w !== null)
    .map((w) => (/\d{6,}/.test(w) ? '' : w))
    .filter(Boolean)
    .join(' ');
  return { text, people, accounts };
}

/** AI's amount must be one the user typed: the same number appears in the line. */
export function amountInLine(amountText: string, line: string): boolean {
  const wanted = Number(amountText);
  if (!Number.isFinite(wanted) || wanted <= 0) return false;
  return lineWords(line).some((w) => {
    const a = readAmount(w);
    return a !== null && Number(a) === wanted;
  });
}

/** Whether the line names a day at all; if not, an AI draft must be dated today. */
export const lineNamesADay = (line: string): boolean =>
  lineWords(line).some((w) => w === 'yesterday' || WEEKDAYS.includes(w) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(w) || /^\d{1,2}(st|nd|rd|th)$/.test(w) || /^\d{1,2}[/-]\d{1,2}/.test(w));


/** For AI-2's question reader (ask.ts): the same name, amount and word matching as typed lines. */
export { findNames as findLineNames, readAmount as readLineAmount, stem as stemWord, shiftDays };
