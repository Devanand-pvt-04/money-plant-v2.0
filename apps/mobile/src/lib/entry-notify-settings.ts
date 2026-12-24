import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

/**
 * CAP-13 settings (decision 0059), kept in the Supabase user's metadata like
 * HOME-6's, so they reach every device and read from the stored session offline.
 */

/** "Notify me": only entries that would wait in Review, every entry, or none. */
export type NotifyMode = 'needed' | 'all' | 'off';

export interface EntryNotifySettings {
  mode: NotifyMode;
  /** "Show amounts on lock screen": off keeps the amount and payee behind the lock. */
  lockScreenAmounts: boolean;
}

const KEY = 'entry_notify';
const DEFAULTS: EntryNotifySettings = { mode: 'needed', lockScreenAmounts: false };
let current: EntryNotifySettings = DEFAULTS;
const listeners = new Set<() => void>();

export function entryNotifySettings(): EntryNotifySettings {
  return current;
}

export function applyEntryNotifySettings(metadata: unknown): void {
  const raw = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[KEY] : undefined;
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const next: EntryNotifySettings = {
    mode: v.mode === 'all' || v.mode === 'off' ? v.mode : 'needed',
    lockScreenAmounts: v.lockScreenAmounts === true,
  };
  if (next.mode === current.mode && next.lockScreenAmounts === current.lockScreenAmounts) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useEntryNotifySettings(): EntryNotifySettings {
  return useSyncExternalStore(subscribe, entryNotifySettings, entryNotifySettings);
}

/** Needs the network: the metadata lives on the server. */
export async function setEntryNotifySettings(change: Partial<EntryNotifySettings>): Promise<void> {
  const next = { ...current, ...change };
  const { error } = await supabase.auth.updateUser({ data: { [KEY]: next } });
  if (error) throw error;
  applyEntryNotifySettings({ [KEY]: next });
}
