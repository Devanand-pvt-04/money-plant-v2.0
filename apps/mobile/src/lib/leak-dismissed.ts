import { useSyncExternalStore } from 'react';
import { notifyLedgerChange } from './events';
import { supabase } from './supabase';

/**
 * HOME-5 (decision 0059): the "Worth a look" findings the user answered
 * "This is fine" to. Kept in the Supabase user's metadata next to the home
 * currency, so every device hides them, no table or migration is needed,
 * and they read from the stored session offline.
 */

const KEY = 'leak_dismissed';
/** The newest keys kept, so the metadata stays small. */
const MAX_KEYS = 400;
let current: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function dismissedLeaks(): ReadonlySet<string> {
  return current;
}

export function applyDismissedLeaks(metadata: unknown): void {
  const value = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[KEY] : undefined;
  const next = new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  if (next.size === current.size && [...next].every((k) => current.has(k))) return;
  current = next;
  for (const listener of listeners) listener();
  notifyLedgerChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDismissedLeaks(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, dismissedLeaks, dismissedLeaks);
}

/** "This is fine": hidden on every device. Needs the network, as the metadata lives on the server. */
export async function dismissLeak(key: string): Promise<void> {
  const next = [...current.values(), key].slice(-MAX_KEYS);
  const { error } = await supabase.auth.updateUser({ data: { [KEY]: next } });
  if (error) throw error;
  applyDismissedLeaks({ [KEY]: next });
}
