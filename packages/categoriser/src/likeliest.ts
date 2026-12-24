import { amountBand, timeOfDay } from './ai';
import type { Direction, PayeeKind } from './rules';
import type { CurrencyCode, Paise } from '@money-plant/core';

/** One entry whose category the user picked or confirmed (CAP-13, decision 0059). */
export interface PickedEntry {
  categoryId: string;
  direction: Direction;
  payeeKind: PayeeKind;
  /** Positive, minor units of `currency`. */
  amount: Paise;
  currency: CurrencyCode;
  /** Local minutes after midnight. */
  minuteOfDay: number;
}

export type EntryShape = Omit<PickedEntry, 'categoryId'>;

/**
 * The categories the user picked most for entries like this one, best first:
 * same direction only, scored by how many of payee kind, amount band and time
 * of day they share (each picked entry counts 1, plus 1 for each match). Used
 * for the notification's one-tap buttons when no rule, pattern, dictionary or
 * AI knows the payee. Ties go to the category picked more recently, so the
 * order of `history` should be oldest first.
 */
export function likeliestCategories(history: readonly PickedEntry[], entry: EntryShape, count = 2): string[] {
  const band = amountBand(entry.amount, entry.currency);
  const time = timeOfDay(entry.minuteOfDay);
  const scores = new Map<string, { score: number; last: number }>();
  history.forEach((h, index) => {
    if (h.direction !== entry.direction) return;
    let score = 1;
    if (h.payeeKind === entry.payeeKind) score += 1;
    if (h.currency === entry.currency && amountBand(h.amount, h.currency) === band) score += 1;
    if (timeOfDay(h.minuteOfDay) === time) score += 1;
    const now = scores.get(h.categoryId) ?? { score: 0, last: -1 };
    scores.set(h.categoryId, { score: now.score + score, last: index });
  });
  return [...scores.entries()]
    .sort(([, a], [, b]) => b.score - a.score || b.last - a.last)
    .slice(0, count)
    .map(([id]) => id);
}
