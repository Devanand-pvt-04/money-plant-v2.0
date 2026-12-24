// "Ask your money" jobs (AI-2, decision 0051).
//
// The phone has already read what it could from the question. It sends the
// question with the names of the user's people and accounts replaced by P1,
// A1, the category names, today's date and the home currency. The model
// answers with a query in a fixed shape, never a number: the phone runs the
// query on its own ledger and works the answer out there. The model never
// sees an entry or an amount from the ledger. The payload and answer are
// cleared within an hour (20261217000000_ai_ask.sql).
//
// HOME-6 (decision 0059): the same job also reads "can I afford a 24k phone
// next week" when the phone couldn't. Then the model returns only what was
// asked about (an amount the question holds, a day, monthly parts); the
// phone works out the answer from its own forecast.

import { lineAmounts } from './draft.ts';
import type { JsonRequest, Model } from './model.ts';

export interface AskPayload {
  /** The question, people and accounts masked, long digit runs removed. */
  question: string;
  people: string[];
  accounts: string[];
  categories: { key: string; name: string }[];
  today: string;
  currency: string;
}

export type AskMeasure = 'total' | 'count' | 'list' | 'average';
export type AskGroup = 'none' | 'category' | 'payee' | 'month' | 'account';

export type AskResult =
  | { answerable: false }
  | {
      answerable: true;
      from: string | null;
      to: string | null;
      flow: 'out' | 'in';
      categories: string[];
      accounts: string[];
      people: string[];
      words: string[];
      /** Plain decimals the user typed in the question ("500"). */
      min: string | null;
      max: string | null;
      measure: AskMeasure;
      groupBy: AskGroup;
      /** Set when the question asks whether something can be afforded. */
      afford: AffordAsk | null;
    };

export interface AffordAsk {
  /** A plain decimal the question holds, or null. */
  amount: string | null;
  /** Today or later, within a year. */
  date: string | null;
  /** Monthly parts, 2 to 60, or null for one go. */
  parts: number | null;
}

const NONE = 'none';
const MAX_QUESTION = 200;
const MAX_WORDS = 5;
const PLACEHOLDER = /^[PA]\d{1,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MEASURES: readonly AskMeasure[] = ['total', 'count', 'list', 'average'];
const GROUPS: readonly AskGroup[] = ['none', 'category', 'payee', 'month', 'account'];
/** How far back a question may reach. */
const MAX_YEARS_BACK = 10;

const SYSTEM = `You turn a question a person asks about their own money into a search over their entries, for a personal finance app used mostly in India.
You never answer the question and never give amounts: the app works the answer out from the search.
P1, P2 are people they know and A1, A2 are their accounts; use those placeholders exactly as written.
Fill in:
- answerable: false if the question isn't about their own past spending or income (advice, the future, the news, anything else).
- from, to: the dates the question covers, YYYY-MM-DD, never after today. Work out named days and festivals ("since Diwali", "last Christmas") from today's date. "" if it names no dates.
- flow: "out" for money spent, "in" for money received.
- categories: category keys from the list the question is about, or [].
- accounts: A placeholders named, or [].
- people: P placeholders named, or [].
- words: shop or payee names in the question, written as in the question ("swiggy"), or []. Not category names, dates or placeholders.
- min, max: an amount range the question names ("over 500" is min "500"), as plain decimals, or "".
- measure: "total" (how much), "count" (how many times), "list" (which entries) or "average" (per month).
- groupBy: "category", "payee" (by shop, or where they spend most), "month", "account", or "none".
- afford: true only if they ask whether they can afford or buy something. Then also fill afford_amount (the price as written, a plain decimal, "" if none), afford_date (when they would buy it, YYYY-MM-DD, today or later, "" if not said) and afford_parts (the number of monthly parts or EMIs as digits, "" for one go). For any other question, afford is false and those three are "".
Only use what the question says.`;

export function parseAskPayload(payload: unknown): AskPayload {
  const value = payload as Partial<Record<keyof AskPayload, unknown>> | null;
  if (!value || typeof value.question !== 'string' || typeof value.today !== 'string' || !DATE.test(value.today)) throw new Error('bad payload');
  const question = value.question.replace(/\d{6,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
  if (question.length === 0) throw new Error('bad payload');
  const tokens = (list: unknown, prefix: string) =>
    Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string' && PLACEHOLDER.test(t) && t.startsWith(prefix)).slice(0, 20) : [];
  const categories = Array.isArray(value.categories)
    ? value.categories
        .map((c) => c as { key?: unknown; name?: unknown } | null)
        .filter((c): c is { key: string; name: string } => typeof c?.key === 'string' && /^[a-z_]+(\.[a-z_]+)?$/.test(c.key) && typeof c.name === 'string')
        .slice(0, 200)
        .map((c) => ({ key: c.key, name: c.name.slice(0, 60) }))
    : [];
  if (categories.length === 0) throw new Error('bad payload');
  const currency = typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency) ? value.currency : 'INR';
  return { question, people: tokens(value.people, 'P'), accounts: tokens(value.accounts, 'A'), categories, today: value.today, currency };
}

export function askRequest(payload: AskPayload): JsonRequest {
  const list = (items: string[]) => ({ type: 'array', items: { type: 'string', enum: items.length > 0 ? items : [NONE] } });
  return {
    name: 'ask_money',
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: [
          `Today: ${payload.today}. Currency: ${payload.currency}.`,
          `People: ${payload.people.join(', ') || 'none'}. Accounts: ${payload.accounts.join(', ') || 'none'}.`,
          `Categories:\n${payload.categories.map((c) => `${c.key}: ${c.name}`).join('\n')}`,
          `Question: ${payload.question}`,
        ].join('\n\n'),
      },
    ],
    schema: {
      type: 'object',
      properties: {
        answerable: { type: 'boolean' },
        from: { type: 'string' },
        to: { type: 'string' },
        flow: { type: 'string', enum: ['out', 'in'] },
        categories: list(payload.categories.map((c) => c.key)),
        accounts: list(payload.accounts),
        people: list(payload.people),
        words: { type: 'array', items: { type: 'string' } },
        min: { type: 'string' },
        max: { type: 'string' },
        measure: { type: 'string', enum: [...MEASURES] },
        groupBy: { type: 'string', enum: [...GROUPS] },
        afford: { type: 'boolean' },
        afford_amount: { type: 'string' },
        afford_date: { type: 'string' },
        afford_parts: { type: 'string' },
      },
      required: ['answerable', 'from', 'to', 'flow', 'categories', 'accounts', 'people', 'words', 'min', 'max', 'measure', 'groupBy', 'afford', 'afford_amount', 'afford_date', 'afford_parts'],
    },
    maxTokens: 900,
  };
}

const validDate = (value: unknown): string | null =>
  typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value) ? value : null;

/**
 * The checks from decision 0051: the query must match the fixed shape, with
 * placeholders and category keys from the request. Dates never run past
 * today or more than 10 years back, an amount must be one the question
 * holds, and a payee word must be words the user typed. A field that fails is
 * dropped, never repaired. The phone shows the filters it ran, so a wrong
 * reading is visible and editable.
 */
export function checkAsk(payload: AskPayload, answer: unknown): AskResult {
  const raw = answer as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') throw new Error('The model answer was not an object');
  const afford = raw.afford === true ? checkAfford(payload, raw) : null;
  if (raw.answerable === false && !afford) return { answerable: false };

  const earliest = `${Number(payload.today.slice(0, 4)) - MAX_YEARS_BACK}${payload.today.slice(4)}`;
  let from = validDate(raw.from);
  let to = validDate(raw.to);
  if (from !== null && (from > payload.today || from < earliest)) from = null;
  if (to !== null && to > payload.today) to = payload.today;
  if (to !== null && to < earliest) to = null;
  if (from !== null && to !== null && from > to) {
    from = null;
    to = null;
  }

  const amounts = lineAmounts(payload.question);
  const amount = (value: unknown): string | null => {
    if (typeof value !== 'string' || !/^\d+(\.\d{1,2})?$/.test(value.trim())) return null;
    const n = Number(value.trim());
    return n > 0 && amounts.includes(n) ? value.trim() : null;
  };
  const pick = (value: unknown, allowed: readonly string[]) =>
    Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && allowed.includes(v)))] : [];
  const asked = payload.question.toLowerCase();
  const words = Array.isArray(raw.words)
    ? [
        ...new Set(
          raw.words
            .filter((w): w is string => typeof w === 'string')
            .map((w) => w.trim().toLowerCase().slice(0, 40))
            .filter((w) => w.length >= 2 && !PLACEHOLDER.test(w.toUpperCase()) && !/^\d+$/.test(w) && asked.includes(w)),
        ),
      ].slice(0, MAX_WORDS)
    : [];
  let min = amount(raw.min);
  let max = amount(raw.max);
  if (min !== null && max !== null && Number(min) > Number(max)) [min, max] = [max, min];

  return {
    answerable: true,
    from,
    to,
    flow: raw.flow === 'in' ? 'in' : 'out',
    categories: pick(raw.categories, payload.categories.map((c) => c.key)),
    accounts: pick(raw.accounts, payload.accounts),
    people: pick(raw.people, payload.people),
    words,
    min,
    max,
    measure: MEASURES.includes(raw.measure as AskMeasure) ? (raw.measure as AskMeasure) : 'total',
    groupBy: GROUPS.includes(raw.groupBy as AskGroup) ? (raw.groupBy as AskGroup) : 'none',
    afford,
  };
}

/** Days ahead an afford question may reach. */
const MAX_AFFORD_DAYS = 366;

/**
 * An afford reading keeps only what the question holds: an amount it names,
 * a day from today up to a year ahead, and 2 to 60 monthly parts. A field
 * that fails is dropped, never repaired; the phone fills in the rest.
 */
function checkAfford(payload: AskPayload, raw: Record<string, unknown>): AffordAsk {
  const amounts = lineAmounts(payload.question);
  const text = typeof raw.afford_amount === 'string' ? raw.afford_amount.trim() : '';
  const amount = /^\d+(\.\d{1,2})?$/.test(text) && Number(text) > 0 && amounts.includes(Number(text)) ? text : null;
  const latest = new Date(Date.parse(`${payload.today}T00:00:00Z`) + MAX_AFFORD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const day = validDate(raw.afford_date);
  const date = day !== null && day >= payload.today && day <= latest ? day : null;
  const partsText = typeof raw.afford_parts === 'string' ? raw.afford_parts.trim() : '';
  const parts = /^\d{1,2}$/.test(partsText) && Number(partsText) >= 2 && Number(partsText) <= 60 && payload.question.includes(partsText) ? Number(partsText) : null;
  return { amount, date, parts };
}

export async function runAsk(model: Model, payload: unknown): Promise<AskResult> {
  const parsed = parseAskPayload(payload);
  return checkAsk(parsed, await model.json(askRequest(parsed)));
}
