// "Type it like a message" jobs (AI-1, decision 0051).
//
// The phone has already read what it could from the typed line. It sends the
// line with the names of the user's people and accounts replaced by P1, A1,
// the category names, today's date and the home currency. The model answers
// with a draft in a fixed shape. The phone fills the add screen with it and
// the user saves; nothing is saved here. The payload and answer are cleared
// within an hour (20261216000000_ai_draft.sql).

import type { JsonRequest, Model } from './model.ts';

export interface DraftPayload {
  /** The typed line, people and accounts masked, long digit runs removed. */
  line: string;
  people: string[];
  accounts: string[];
  categories: { key: string; name: string }[];
  today: string;
  currency: string;
}

export interface DraftResult {
  /** The amount as the user wrote it, as a plain decimal ("1200.50"). */
  amount: string | null;
  direction: 'debit' | 'credit' | null;
  date: string | null;
  payee: string | null;
  key: string | null;
  account: string | null;
  people: string[];
  paidBy: string | null;
  split: boolean;
}

const UNKNOWN = 'unknown';
const NONE = 'none';
const MAX_LINE = 200;
const PLACEHOLDER = /^[PA]\d{1,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** How far back a typed entry may be dated. */
const MAX_DAYS_BACK = 62;

const SYSTEM = `You turn one short line a person typed into a draft entry for a personal finance app used mostly in India.
P1, P2 are people they know and A1, A2 are their accounts; use those placeholders exactly as written, never invent names for them.
Fill in:
- amount: the number they typed for the money, as a plain decimal without commas ("2k" is 2000), or "" if there is none.
- direction: "debit" for money spent or paid, "credit" for money received.
- date: YYYY-MM-DD. Today unless the line names another day ("yesterday", "on Sunday", "12 Dec"); never a future day.
- payee: the shop or business paid, in everyday spelling, or "" if none is named. Never a P placeholder.
- key: the best category key from the list, or "${UNKNOWN}".
- account: the A placeholder paid from or into, or "${NONE}".
- people: P placeholders who shared it or were with them.
- paidBy: the P placeholder who paid instead of the user, or "${NONE}".
- split: true if they split or shared it.
Only use what the line says.`;

const words = (line: string) =>
  line
    .toLowerCase()
    .split(/[\s,;:!?()"]+/)
    .map((w) => w.replace(/^[.]+|[.]+$/g, ''))
    .filter(Boolean);

/** Numbers the line holds, as plain decimals: "₹1,200.50" is 1200.5, "2k" is 2000. Not the 1 in a placeholder like P1. */
export function lineAmounts(line: string): number[] {
  const found: number[] = [];
  for (const m of line.toLowerCase().matchAll(/(?<![a-z\d.,])(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,2}))?(k\b)?(?![a-z\d])/g)) {
    const whole = Number(m[1]!.replace(/,/g, ''));
    found.push(m[3] ? whole * 1000 : Number(`${whole}${m[2] ? `.${m[2]}` : ''}`));
  }
  return found;
}

const namesADay = (line: string) =>
  words(line).some((w) => w === 'yesterday' || WEEKDAYS.includes(w) || MONTHS.test(w) || /^\d{1,2}(st|nd|rd|th)$/.test(w) || /^\d{1,2}[/-]\d{1,2}/.test(w));

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function parseDraftPayload(payload: unknown): DraftPayload {
  const value = payload as Partial<Record<keyof DraftPayload, unknown>> | null;
  if (!value || typeof value.line !== 'string' || typeof value.today !== 'string' || !DATE.test(value.today)) throw new Error('bad payload');
  const line = value.line.replace(/\d{6,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE);
  if (line.length === 0) throw new Error('bad payload');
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
  return { line, people: tokens(value.people, 'P'), accounts: tokens(value.accounts, 'A'), categories, today: value.today, currency };
}

export function draftRequest(payload: DraftPayload): JsonRequest {
  const keys = [...new Set([...payload.categories.map((c) => c.key), UNKNOWN])];
  return {
    name: 'draft_entry',
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: [
          `Today: ${payload.today}. Currency: ${payload.currency}.`,
          `People: ${payload.people.join(', ') || 'none'}. Accounts: ${payload.accounts.join(', ') || 'none'}.`,
          `Categories:\n${payload.categories.map((c) => `${c.key}: ${c.name}`).join('\n')}`,
          `Line: ${payload.line}`,
        ].join('\n\n'),
      },
    ],
    schema: {
      type: 'object',
      properties: {
        amount: { type: 'string' },
        direction: { type: 'string', enum: ['debit', 'credit'] },
        date: { type: 'string' },
        payee: { type: 'string' },
        key: { type: 'string', enum: keys },
        account: { type: 'string', enum: [...payload.accounts, NONE] },
        people: { type: 'array', items: { type: 'string', enum: payload.people.length > 0 ? payload.people : [NONE] } },
        paidBy: { type: 'string', enum: [...payload.people, NONE] },
        split: { type: 'boolean' },
      },
      required: ['amount', 'direction', 'date', 'payee', 'key', 'account', 'people', 'paidBy', 'split'],
    },
    maxTokens: 900,
  };
}

/**
 * The checks from decision 0051: the amount must be one the user typed, the
 * date today or one the line names (never in the future, at most two months
 * back), placeholders only ones the phone sent, the key from the list. A field
 * that fails is dropped, never repaired; an answer with nothing usable fails.
 */
export function checkDraft(payload: DraftPayload, answer: unknown): DraftResult {
  const raw = answer as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') throw new Error('The model answer was not an object');
  const people = new Set(payload.people);
  const keys = new Set(payload.categories.map((c) => c.key));

  let amount: string | null = null;
  if (typeof raw.amount === 'string' && /^\d+(\.\d{1,2})?$/.test(raw.amount.trim())) {
    const value = Number(raw.amount.trim());
    if (value > 0 && lineAmounts(payload.line).includes(value)) amount = raw.amount.trim();
  }
  let date: string | null = typeof raw.date === 'string' && DATE.test(raw.date) ? raw.date : null;
  if (date) {
    const back = daysBetween(date, payload.today);
    if (back < 0 || back > MAX_DAYS_BACK || (back > 0 && !namesADay(payload.line))) date = null;
  }
  const payee =
    typeof raw.payee === 'string'
      ? raw.payee.replace(/\d{6,}/g, ' ').replace(/\b[PA]\d{1,2}\b/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || null
      : null;
  const result: DraftResult = {
    amount,
    direction: raw.direction === 'credit' ? 'credit' : raw.direction === 'debit' ? 'debit' : null,
    date,
    payee,
    key: typeof raw.key === 'string' && keys.has(raw.key) ? raw.key : null,
    account: typeof raw.account === 'string' && payload.accounts.includes(raw.account) ? raw.account : null,
    people: Array.isArray(raw.people) ? [...new Set(raw.people.filter((p): p is string => typeof p === 'string' && people.has(p)))] : [],
    paidBy: typeof raw.paidBy === 'string' && people.has(raw.paidBy) ? raw.paidBy : null,
    split: raw.split === true,
  };
  if (!result.amount && !result.key && !result.payee) throw new Error('The model answer had nothing usable');
  return result;
}

export async function runDraft(model: Model, payload: unknown): Promise<DraftResult> {
  const parsed = parseDraftPayload(payload);
  return checkDraft(parsed, await model.json(draftRequest(parsed)));
}
