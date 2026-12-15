// "What is this charge?" jobs (AI-3, decision 0051).
//
// The user asks about one entry whose payee is cryptic. The phone sends what a
// categorise job sends for that payee (a cleaned label, a business UPI ID, an
// amount band, a time of day, money in or out) and the category names. The
// model answers with an everyday name, the kind of business, a category key
// and one short reason. The phone shows it as an "AI guess"; nothing is saved
// until the user accepts it, and an answer is never shared to the dictionary.

import { parsePayload, type CategoriseCategory, type CategoriseItem } from './categorise.ts';
import type { JsonRequest, Model } from './model.ts';

export interface ExplainPayload {
  item: CategoriseItem;
  categories: CategoriseCategory[];
}

export interface ExplainResult {
  /** The business's everyday name, or null when the model doesn't know it. */
  name: string | null;
  /** What it sells or does, a few words: "payment gateway", "electricity board". */
  business: string | null;
  /** A key from the payload's categories, or null. */
  key: string | null;
  /** One short sentence on why. */
  reason: string | null;
  confidence: number;
}

const UNKNOWN = 'unknown';
const LONG_DIGITS = /\d{6,}/g;
const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;

const SYSTEM = `You explain unclear payment descriptions for a personal finance app used mostly in India.
Bank statements and SMS often show a payee as a gateway code ("RAZ*", "PAYU*", "BILLDESK*", "CCAVENUE"), a company's legal name, or a short form.
For the one payment given, say who was most likely paid: the business's everyday name, what kind of business it is in a few words, the best category key from the list, and one short sentence on how you read the description.
If you can't tell, use "${UNKNOWN}" for the category, leave the name empty, and say so in the reason. Never guess a person's name.
Be strict with confidence: 0.9 or more only for a business you clearly recognise; a cryptic code or a generic word like "enterprises" gets 0.5 or less.
Don't mention amounts or dates.`;

const clean = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replace(LINK, ' ').replace(LONG_DIGITS, ' ').replace(/\s+/g, ' ').trim();
  return text.length === 0 ? null : text.slice(0, max);
};

/** Reads and checks an explain job's payload, with the same cleaning as a categorise job. */
export function parseExplainPayload(payload: unknown): ExplainPayload {
  const value = payload as { item?: unknown; categories?: unknown } | null;
  if (!value || typeof value.item !== 'object' || value.item === null) throw new Error('bad payload');
  const { items, categories } = parsePayload({ items: [value.item], categories: value.categories });
  return { item: items[0]!, categories };
}

export function explainRequest(payload: ExplainPayload): JsonRequest {
  const { item } = payload;
  const payment = {
    label: item.label,
    upi: item.vpa ?? undefined,
    amount: item.amountBand,
    time: item.timeOfDay,
    direction: item.direction === 'credit' ? 'money in' : 'money out',
  };
  return {
    name: 'explain',
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: `Categories:\n${payload.categories.map((c) => `${c.key}: ${c.name}`).join('\n')}\n\nPayment:\n${JSON.stringify(payment, null, 1)}`,
      },
    ],
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        business: { type: 'string' },
        key: { type: 'string', enum: [...new Set([...payload.categories.map((c) => c.key), UNKNOWN])] },
        reason: { type: 'string' },
        confidence: { type: 'number' },
      },
      required: ['name', 'business', 'key', 'reason', 'confidence'],
    },
    maxTokens: 900,
  };
}

/**
 * Keeps only what the model may say: a key from the list, short texts with
 * no links or long digit runs, and a confidence between 0 and 1. An unknown
 * key means "don't know", so its confidence is 0 and no name is kept.
 */
export function checkExplainAnswer(payload: ExplainPayload, answer: unknown): ExplainResult {
  const raw = answer as Partial<Record<keyof ExplainResult, unknown>> | null;
  if (!raw || typeof raw !== 'object') throw new Error('The model answer was not an object');
  const keys = new Set(payload.categories.map((c) => c.key));
  const key = typeof raw.key === 'string' && keys.has(raw.key) ? raw.key : null;
  const confidence = key && typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0;
  return {
    name: key ? clean(raw.name, 60) : null,
    business: clean(raw.business, 60),
    key,
    reason: clean(raw.reason, 160),
    confidence,
  };
}

export async function runExplain(model: Model, payload: unknown): Promise<ExplainResult> {
  const parsed = parseExplainPayload(payload);
  return checkExplainAnswer(parsed, await model.json(explainRequest(parsed)));
}
