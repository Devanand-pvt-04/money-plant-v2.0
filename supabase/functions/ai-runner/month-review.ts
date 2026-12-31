// Month review jobs (BUD-4, decisions 0012, 0044 and 0047), from v1's PC
// worker, made multi-currency.
//
// The phone sends the facts its review screen already shows, in whole units of
// the home currency, with payee names stripped of long digit runs. The model
// only words them. Every amount it writes must be one of the facts, in the
// facts' currency, and every percent one of the facts' percents.

import type { JsonRequest, Model } from './model.ts';

/** The facts the phone sends; the same shape as MonthReviewFacts in packages/core. */
export interface ReviewFacts {
  month: string;
  currency: string;
  spent: number;
  budget: number | null;
  overspends: { category: string; largest: { id: string; [key: string]: unknown }[]; [key: string]: unknown }[];
  biggest: unknown[];
  [key: string]: unknown;
}

export interface ReviewCause {
  category: string;
  text: string;
  transactionIds: string[];
}

export interface MonthReviewResult {
  summary: string;
  causes: ReviewCause[];
  habits: { title: string; text: string }[];
  wentWell: string[];
  tryNext: string[];
}

const MAX_FACTS_BYTES = 32_000;
const MAX_SUMMARY = 700;
const MAX_CAUSE = 300;
const MAX_HABITS = 6;
const MAX_HABIT_TITLE = 60;
const MAX_ITEM = 320;
const MAX_LIST = 3;
/** A figure in the text may be rounded by this much and still count as one from the facts. */
const ROUNDING = 0.02;

/** Symbols written before an amount, for the currencies most users have. Others are written with their code. */
const SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥' };
const DOLLARS = ['USD', 'AUD', 'CAD', 'SGD', 'NZD', 'HKD'];
/** Codes the checks recognise in the text, besides the facts' own. */
const CODES = new Set(['INR', 'USD', 'EUR', 'GBP', 'JPY', 'AED', 'SAR', 'QAR', 'KWD', 'OMR', 'BHD', 'SGD', 'AUD', 'CAD', 'NZD', 'HKD', 'CHF', 'CNY', 'MYR', 'THB', 'LKR', 'NPR', 'BDT', 'PKR', 'ZAR', 'SEK', 'NOK', 'DKK']);
/** Which currencies a symbol or word may mean. */
const MARKERS: Record<string, string[]> = {
  '₹': ['INR'],
  rs: ['INR'],
  rupees: ['INR'],
  rupee: ['INR'],
  $: DOLLARS,
  dollars: DOLLARS,
  dollar: DOLLARS,
  '€': ['EUR'],
  euros: ['EUR'],
  euro: ['EUR'],
  '£': ['GBP'],
  pounds: ['GBP'],
  '¥': ['JPY'],
  yen: ['JPY'],
  dirhams: ['AED'],
  riyals: ['SAR', 'QAR', 'OMR'],
  dinars: ['KWD', 'BHD'],
};

/** A whole amount as the write-up should show it: ₹12,500, $1,200, AED 4,000. */
export function writeAmount(value: number, currency: string): string {
  const grouped = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 0 }).format(value);
  const symbol = SYMBOLS[currency];
  return symbol ? `${symbol}${grouped}` : `${currency} ${grouped}`;
}

function system(currency: string): string {
  const example = writeAmount(12500, currency);
  return `You write a detailed month review for a personal finance app.
You get the month's facts as JSON. Amounts are whole units of ${currency}. "habits" holds numbers the app already worked out about how the user spent: use them, never work out new ones.
Write:
- "summary": 3 or 4 plain sentences on how the month went: spending against the budget and income, how much was kept, and the two or three things that stand out. Speak to the user as "you".
- "habits": 3 to 6 insights about the user's spending habits, each with a short "title" (a few words, like "Weekends cost double") and a "text" of 1 or 2 sentences backed by figures from "habits", "vsUsual" or "overspends": weekends against weekdays, small payments, late-night spending, how much went in the first half of the month, no-spend days, the busiest day, the places that took the most, and categories well above or below their usual. Skip a habit the facts don't support (for example 0 late-night payments).
- "wentWell": 1 to 3 sentences on what went well (under budget, below usual, no-spend days, money kept). Empty if nothing did.
- "tryNext": 1 to 3 practical, specific ideas for next month that follow from the habits, each one sentence. Only about spending, budgets, the goals in "goals" and the "checkup": for a goal whose "behind" is above 0, one idea may say that setting aside its "monthly" amount gets it back on track by its "due" date.
- When "checkup" is there (a money check-up ladder: "step" is the step the user is on, one of bills, safety, debt, spending, growing; never a credit score): one "tryNext" idea may explain that step in plain words with its own numbers, for example how far "safetyNet" is from its "target", or a budget in "budgetsOverAgain" set to its "usual".
- "causes": for each category in "overspends", one sentence on why it went over, naming the payees or entries behind it, and the IDs of the "largest" entries you mention in "transactionIds".
Rules: use only figures from the facts. Write every amount in ${currency} like ${example}, or a percent as given (16%). Don't add, subtract, multiply or invent any figure; "weekendTimes" may be written as "2.1 times". Don't give investment, loan or tax advice. No greetings, no emoji.`;
}

export function parseFacts(payload: unknown): ReviewFacts {
  const facts = payload as Partial<ReviewFacts> | null;
  if (!facts || typeof facts.month !== 'string' || typeof facts.spent !== 'number' || !Array.isArray(facts.overspends) || !Array.isArray(facts.biggest)) {
    throw new Error('bad payload');
  }
  if (JSON.stringify(facts).length > MAX_FACTS_BYTES) throw new Error('bad payload');
  const currency = typeof facts.currency === 'string' && /^[A-Z]{3}$/.test(facts.currency) ? facts.currency : 'INR';
  return { ...facts, currency } as ReviewFacts;
}

export function reviewRequest(facts: ReviewFacts): JsonRequest {
  return {
    name: 'month_review',
    messages: [
      { role: 'system', content: system(facts.currency) },
      { role: 'user', content: JSON.stringify(facts) },
    ],
    schema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        habits: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['title', 'text'] },
        },
        wentWell: { type: 'array', items: { type: 'string' } },
        tryNext: { type: 'array', items: { type: 'string' } },
        causes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string' },
              text: { type: 'string' },
              transactionIds: { type: 'array', items: { type: 'string' } },
            },
            required: ['category', 'text', 'transactionIds'],
          },
        },
      },
      required: ['summary', 'habits', 'wentWell', 'tryNext', 'causes'],
    },
    maxTokens: 4000,
  };
}

/** Every amount in the facts: the only ones the write-up may quote. */
export function factFigures(facts: ReviewFacts): number[] {
  const figures: number[] = [];
  const walk = (value: unknown, key: string) => {
    if (typeof value === 'number' && key !== 'count') figures.push(Math.abs(value));
    else if (Array.isArray(value)) for (const item of value) walk(item, key);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(facts, '');
  return figures;
}

/** Every percent in the facts: the only ones the write-up may quote. */
export function factPercents(facts: ReviewFacts): number[] {
  const percents: number[] = [];
  const walk = (value: unknown, key: string) => {
    if (typeof value === 'number' && /percent$/i.test(key)) percents.push(Math.abs(value));
    else if (Array.isArray(value)) for (const item of value) walk(item, key);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(facts, '');
  return percents;
}

/** Percent figures in a text ("16%", "16 per cent"). */
export function quotedPercents(text: string): number[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|per ?cent\b)/gi)].map((m) => Number(m[1]));
}

export interface QuotedFigure {
  value: number;
  /** The currencies its symbol, word or code may mean. */
  currencies: string[];
}

const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const UNIT = String.raw`(?:\s*(k|K|thousand|lakhs?|Lakhs?|lacs?|L|crores?|Crores?|cr|Cr|mn|million|m|M)\b)?`;
const WORDS = 'rupees|rupee|dollars|dollar|euros|euro|pounds|yen|dirhams|riyals|dinars';

function scale(value: string, unit: string | undefined): number {
  const n = Number(value.replace(/,/g, ''));
  const u = unit?.toLowerCase();
  if (!u) return n;
  if (u === 'k' || u === 'thousand') return n * 1000;
  if (u.startsWith('lakh') || u.startsWith('lac') || u === 'l') return n * 100_000;
  if (u.startsWith('crore') || u === 'cr') return n * 10_000_000;
  return n * 1_000_000;
}

function markerCurrencies(marker: string, currency: string): string[] {
  const m = marker.replace(/\.$/, '');
  if (/^[A-Z]{3}$/.test(m)) return [m];
  return MARKERS[m.toLowerCase()] ?? [currency];
}

/**
 * Amounts in a text, with the currency each was written in: a symbol, Rs, a
 * code before it ("₹12,500", "AED 4,000"), or a code or word after it
 * ("4,000 dirhams"). Codes count only in capitals, so an ordinary word is
 * never read as one.
 */
export function quotedFigures(text: string, currency = 'INR'): QuotedFigure[] {
  const codes = [...new Set([...CODES, currency])].join('|');
  const figures: QuotedFigure[] = [];
  const before = new RegExp(String.raw`(₹|\$|€|£|¥|\b[Rr]s\.?|\b(?:${codes})\b)\s?${NUMBER}${UNIT}`, 'g');
  for (const match of text.matchAll(before)) {
    figures.push({ value: scale(match[2]!, match[3]), currencies: markerCurrencies(match[1]!, currency) });
  }
  const after = new RegExp(String.raw`(?<![₹$€£¥\d.,])${NUMBER}${UNIT}\s*(${codes}|${WORDS})\b`, 'g');
  for (const match of text.matchAll(after)) {
    figures.push({ value: scale(match[1]!, match[2]), currencies: markerCurrencies(match[3]!, currency) });
  }
  return figures;
}

const known = (figure: number, figures: readonly number[]) => figures.some((f) => Math.abs(figure - f) <= Math.max(1, Math.abs(f) * ROUNDING));

/**
 * The checks of decisions 0012 and 0044: a summary that quotes an amount or
 * percent not in the facts, or an amount in another currency, fails the job
 * (it is retried once); a cause that does, or that names a category or
 * transaction ID not in the facts, is dropped, and so is any other item.
 */
export function checkReview(answer: unknown, facts: ReviewFacts): MonthReviewResult {
  const raw = answer as { summary?: unknown; causes?: unknown; habits?: unknown; wentWell?: unknown; tryNext?: unknown } | null;
  const summary = typeof raw?.summary === 'string' ? raw.summary.trim() : '';
  if (summary.length === 0) throw new Error('The model answer had no summary');
  if (summary.length > MAX_SUMMARY) throw new Error('The summary was too long');
  const figures = factFigures(facts);
  const percents = factPercents(facts);
  const fits = (text: string) =>
    quotedFigures(text, facts.currency).every((f) => f.currencies.includes(facts.currency) && known(f.value, figures)) &&
    // Decision 0044: a percent may be off by one point from rounding.
    quotedPercents(text).every((p) => percents.some((q) => Math.abs(p - q) <= 1));
  if (!fits(summary)) throw new Error('The summary quoted a figure not in the facts');

  const causes: ReviewCause[] = [];
  for (const item of Array.isArray(raw?.causes) ? raw.causes : []) {
    const cause = item as Partial<ReviewCause> | null;
    const overspend = facts.overspends.find((o) => o.category === cause?.category);
    const text = typeof cause?.text === 'string' ? cause.text.trim() : '';
    if (!overspend || text.length === 0 || text.length > MAX_CAUSE) continue;
    if (causes.some((c) => c.category === overspend.category)) continue;
    const ids = Array.isArray(cause?.transactionIds) ? cause.transactionIds : [];
    if (!ids.every((id) => overspend.largest.some((entry) => entry.id === id))) continue;
    if (!fits(text)) continue;
    causes.push({ category: overspend.category, text, transactionIds: [...new Set(ids as string[])] });
  }

  const habits: { title: string; text: string }[] = [];
  for (const item of Array.isArray(raw?.habits) ? raw.habits : []) {
    const h = item as { title?: unknown; text?: unknown } | null;
    const title = typeof h?.title === 'string' ? h.title.trim() : '';
    const text = typeof h?.text === 'string' ? h.text.trim() : '';
    if (!title || !text || title.length > MAX_HABIT_TITLE || text.length > MAX_ITEM || !fits(title) || !fits(text)) continue;
    if (habits.length < MAX_HABITS) habits.push({ title, text });
  }
  const list = (value: unknown) =>
    (Array.isArray(value) ? value : [])
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter((v) => v.length > 0 && v.length <= MAX_ITEM && fits(v))
      .slice(0, MAX_LIST);
  return { summary, causes, habits, wentWell: list(raw?.wentWell), tryNext: list(raw?.tryNext) };
}

export async function runMonthReview(model: Model, payload: unknown): Promise<MonthReviewResult> {
  const facts = parseFacts(payload);
  return checkReview(await model.json(reviewRequest(facts)), facts);
}
