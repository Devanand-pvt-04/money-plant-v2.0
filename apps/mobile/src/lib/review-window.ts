import { useSyncExternalStore } from 'react';
import { REVIEW_EARLY_CHOICES, monthOf, reviewWindowOpen, type MonthKey, type ReviewEarly } from '@money-plant/core';
import * as SecureStore from './secure-store';
import { notifyLedgerChange } from './events';
import { kvGet, kvRemove, kvSet } from './kv';

/**
 * BUD-4 (decision 0043): Settings → Month review. How many hours before a
 * month ends its review opens: 0 is "on the 1st", as before. Remembered on
 * this phone.
 */
const EARLY_KEY = 'review.opens_early';

function read(): ReviewEarly {
  try {
    const value = Number(SecureStore.getItem(EARLY_KEY));
    return (REVIEW_EARLY_CHOICES as readonly number[]).includes(value) ? (value as ReviewEarly) : 0;
  } catch {
    return 0;
  }
}

let early = read();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function reviewEarly(): ReviewEarly {
  return early;
}

export function useReviewEarly(): ReviewEarly {
  return useSyncExternalStore(subscribe, reviewEarly);
}

/** Changes the setting. The caller schedules the notification again (scheduleMonthReview). */
export function setReviewEarly(next: ReviewEarly): void {
  if (next === early) return;
  early = next;
  try {
    SecureStore.setItem(EARLY_KEY, String(next));
  } catch {
    // Kept for this session only.
  }
  for (const listener of listeners) listener();
  notifyLedgerChange();
}

/** Whether the current month's review is open before the month has ended. */
export function reviewOpenEarly(month: MonthKey, now = new Date()): boolean {
  return month === monthOf(now) && reviewWindowOpen(month, now, early);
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
