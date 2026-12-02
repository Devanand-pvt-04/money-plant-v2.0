import { currencyInfo, formatMoney, type CurrencyCode, type Paise } from '@money-plant/core';

/** Band edges in whole units of the amount's currency. */
const BAND_EDGES = [100, 500, 2_000, 10_000, 50_000] as const;

/**
 * The AI gets an amount band in the amount's own currency, never the exact
 * amount: "under ₹100", "$500 to $2,000", "over KWD 50,000".
 */
export function amountBand(amount: Paise, currency: CurrencyCode): string {
  const unit = 10 ** currencyInfo(currency).decimals;
  const whole = (units: number) => formatMoney(units * unit, currency).replace(/\.0+$/, '');
  const abs = Math.abs(amount);
  const upper = BAND_EDGES.findIndex((edge) => abs < edge * unit);
  if (upper === -1) return `over ${whole(BAND_EDGES[BAND_EDGES.length - 1]!)}`;
  if (upper === 0) return `under ${whole(BAND_EDGES[0])}`;
  return `${whole(BAND_EDGES[upper - 1]!)} to ${whole(BAND_EDGES[upper]!)}`;
}

/** "morning" and so on, from local minutes after midnight. */
export function timeOfDay(minuteOfDay: number): string {
  const hour = Math.floor(minuteOfDay / 60);
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 21) return 'evening';
  return 'night';
}

/**
 * A UPI ID is sent to the AI only when it can't identify a person: no phone
 * number and no long digit run (account numbers).
 */
export function shareableVpa(vpa: string | null): string | null {
  if (!vpa) return null;
  return /\d{6,}/.test(vpa) ? null : vpa.toLowerCase();
}

/** One merchant the phone could not categorise locally, as sent to the categorise edge function. */
export interface AiCategoriseItem {
  /** Normalised merchant name; also the cache key. */
  merchant: string;
  /** The label as printed, without digits that could be account or phone numbers. */
  label: string;
  vpa: string | null;
  /** See amountBand. */
  amountBand: string;
  timeOfDay: string;
  direction: 'debit' | 'credit';
}

export interface AiCategoriseResult {
  merchant: string;
  /** A standard category key, or null when the function had no answer. */
  key: string | null;
  name: string | null;
  confidence: number;
  source: 'dictionary' | 'ai';
}
