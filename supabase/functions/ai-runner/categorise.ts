// Categorise jobs (decisions 0012 and 0047), from v1's PC worker.
//
// One job per merchant, queued by the categorise function. Jobs that share a
// category list go to the model together. The model sees a cleaned merchant
// label, a business UPI ID, an amount band, a time of day and the category
// names: never SMS text, account numbers or phone numbers.

import type { JsonRequest, Model } from './model.ts';

export interface CategoriseItem {
  merchant: string;
  label: string;
  vpa: string | null;
  amountBand: string;
  timeOfDay: string;
  direction: 'debit' | 'credit';
}

export interface CategoriseCategory {
  key: string;
  name: string;
}

export interface CategorisePayload {
  items: CategoriseItem[];
  categories: CategoriseCategory[];
}

export interface CategoriseAnswer {
  merchant: string;
  /** A key from the payload's categories, or null when the model couldn't tell. */
  key: string | null;
  /** The merchant's everyday name as the model would write it. */
  name: string | null;
  confidence: number;
}

export interface CategoriseResult {
  results: CategoriseAnswer[];
}

const UNKNOWN = 'unknown';
const MAX_ITEMS = 25;
const MAX_CATEGORIES = 200;
/** Long digit runs could be an account or phone number: never sent, never kept. */
const LONG_DIGITS = /\d{6,}/g;

const SYSTEM = `You categorise payments for a personal finance app used mostly in India.
Each payment has a merchant label as the bank printed it, sometimes a UPI ID, a rough amount and a time of day.
For each one, pick the single best category key from the list, or "${UNKNOWN}" if you can't tell what the business sells.
Also give the merchant's everyday name (for example "Swiggy" for "SWIGGY INSTAMART BANGALORE") and your confidence from 0 to 1.
Be strict with confidence: 0.9 or more only for a business you clearly recognise. A cryptic code, a person's name or a generic word like "enterprises" or "traders" gets 0.5 or less.
Answer for every merchant in the input, using its "merchant" value unchanged.`;

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(LONG_DIGITS, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Reads and checks a categorise job's payload. Digits that slipped through are removed again. */
export function parsePayload(payload: unknown): CategorisePayload {
  const value = payload as { items?: unknown; categories?: unknown } | null;
  if (!value || !Array.isArray(value.items) || !Array.isArray(value.categories)) throw new Error('bad payload');
  const items: CategoriseItem[] = [];
  for (const raw of value.items.slice(0, MAX_ITEMS)) {
    const item = raw as Partial<Record<keyof CategoriseItem, unknown>> | null;
    if (typeof item?.merchant !== 'string' || item.merchant.length === 0 || item.merchant.length > 80) continue;
    items.push({
      merchant: item.merchant,
      label: text(item.label, 120),
      vpa: typeof item.vpa === 'string' && !/\d{6,}/.test(item.vpa) ? item.vpa.slice(0, 80) : null,
      amountBand: text(item.amountBand, 40),
      timeOfDay: text(item.timeOfDay, 20),
      direction: item.direction === 'credit' ? 'credit' : 'debit',
    });
  }
  const categories = value.categories
    .map((c) => c as Partial<CategoriseCategory> | null)
    .filter((c): c is CategoriseCategory => typeof c?.key === 'string' && /^[a-z_]+(\.[a-z_]+)?$/.test(c.key) && typeof c.name === 'string')
    .slice(0, MAX_CATEGORIES)
    .map((c) => ({ key: c.key, name: c.name.slice(0, 60) }));
  if (items.length === 0 || categories.length === 0) throw new Error('bad payload');
  return { items, categories };
}

export function categoriseRequest(payload: CategorisePayload): JsonRequest {
  const keys = payload.categories.map((c) => c.key);
  const categories = payload.categories.map((c) => `${c.key}: ${c.name}`).join('\n');
  const payments = payload.items.map((item) => ({
    merchant: item.merchant,
    label: item.label,
    upi: item.vpa ?? undefined,
    amount: item.amountBand,
    time: item.timeOfDay,
    direction: item.direction === 'credit' ? 'money in' : 'money out',
  }));
  return {
    name: 'categorise',
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Categories:\n${categories}\n\nPayments:\n${JSON.stringify(payments, null, 1)}` },
    ],
    schema: {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              merchant: { type: 'string' },
              key: { type: 'string', enum: [...new Set([...keys, UNKNOWN])] },
              name: { type: 'string' },
              confidence: { type: 'number' },
            },
            required: ['merchant', 'key', 'name', 'confidence'],
          },
        },
      },
      required: ['results'],
    },
    maxTokens: 800 + 120 * payload.items.length,
  };
}

/**
 * Keeps only what the model may say: one answer per merchant that was asked
 * about, a key from the list, a short name and a confidence between 0 and 1.
 * A merchant the model skipped comes back as unknown.
 */
export function checkAnswer(payload: CategorisePayload, answer: unknown): CategoriseResult {
  const keys = new Set(payload.categories.map((c) => c.key));
  const raw = (answer as { results?: unknown } | null)?.results;
  if (!Array.isArray(raw)) throw new Error('The model answer had no results');
  const byMerchant = new Map<string, CategoriseAnswer>();
  for (const entry of raw as Partial<Record<keyof CategoriseAnswer, unknown>>[]) {
    if (typeof entry?.merchant !== 'string' || byMerchant.has(entry.merchant)) continue;
    const key = typeof entry.key === 'string' && keys.has(entry.key) ? entry.key : null;
    const confidence = typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? Math.min(1, Math.max(0, entry.confidence)) : 0;
    const name = typeof entry.name === 'string' ? entry.name.replace(LONG_DIGITS, '').trim().slice(0, 80) || null : null;
    byMerchant.set(entry.merchant, { merchant: entry.merchant, key, name, confidence: key ? confidence : 0 });
  }
  if (!payload.items.some((item) => byMerchant.has(item.merchant))) throw new Error('The model answer named none of the merchants');
  return {
    results: payload.items.map((item) => byMerchant.get(item.merchant) ?? { merchant: item.merchant, key: null, name: null, confidence: 0 }),
  };
}

export async function runCategorise(model: Model, payload: unknown): Promise<CategoriseResult> {
  const parsed = parsePayload(payload);
  return checkAnswer(parsed, await model.json(categoriseRequest(parsed)));
}
