import { monthOf, reviewChanges, reviewWindowOpen, type MonthKey, type ReviewChanges, type ReviewSnapshot } from '@money-plant/core';
import { notifyLedgerChange } from './events';
import { kvGet, kvRemove, kvSet } from './kv';

/**
 * BUD-4 (decision 0066): whether the current month's review is open before
 * the month has ended: all of its last day. There is no setting any more.
 */
export function reviewOpenEarly(month: MonthKey, now = new Date()): boolean {
  return month === monthOf(now) && reviewWindowOpen(month, now);
}

const closedKey = (month: MonthKey) => `review.closed.${month}`;

/** When the user closed `month` early with "I'm done", or null. */
export async function closedAt(month: MonthKey): Promise<string | null> {
  return kvGet(closedKey(month));
}

/** "I'm done with November": the month counts as finished on this phone, so its AI write-up can be written now. */
export async function closeMonth(month: MonthKey): Promise<void> {
  await kvSet(closedKey(month), new Date().toISOString());
  notifyLedgerChange();
}

/** Reopen: takes back "I'm done"; the month finishes by itself at midnight. */
export async function reopenMonth(month: MonthKey): Promise<void> {
  await kvRemove(closedKey(month));
  notifyLedgerChange();
}

const notesKey = (month: MonthKey) => `review.changed.${month}`;

/** What re-settling changed in a month's carries and covers, one line per category, until the user taps OK. */
export async function changeNotes(month: MonthKey): Promise<string[]> {
  try {
    return Object.values(JSON.parse((await kvGet(notesKey(month))) ?? '{}') as Record<string, string>);
  } catch {
    return [];
  }
}

/** Adds or replaces lines, keyed by category, so a category that changes twice shows once. */
export async function addChangeNotes(month: MonthKey, notes: Record<string, string>): Promise<void> {
  let saved: Record<string, string> = {};
  try {
    saved = JSON.parse((await kvGet(notesKey(month))) ?? '{}') as Record<string, string>;
  } catch {
    // Start again.
  }
  await kvSet(notesKey(month), JSON.stringify({ ...saved, ...notes }));
}

export async function dismissChangeNotes(month: MonthKey): Promise<void> {
  await kvRemove(notesKey(month));
  notifyLedgerChange();
}

const seenKey = (month: MonthKey) => `review.seen.${month}`;

/**
 * BUD-4 (decision 0066): what changed in `month`'s review since it was last
 * opened, then saves what it shows now. Null the first time, and when
 * nothing changed. Call once per visit; markSeen keeps the saved view up to
 * date while the review stays open.
 */
export async function lookAtReview(month: MonthKey, now: ReviewSnapshot): Promise<ReviewChanges | null> {
  let before: ReviewSnapshot | null = null;
  try {
    before = JSON.parse((await kvGet(seenKey(month))) ?? 'null') as ReviewSnapshot | null;
  } catch {
    // Saved by an older version, or damaged: start again.
  }
  await markSeen(month, now);
  return before ? reviewChanges(before, now) : null;
}

export async function markSeen(month: MonthKey, now: ReviewSnapshot): Promise<void> {
  await kvSet(seenKey(month), JSON.stringify(now));
}
