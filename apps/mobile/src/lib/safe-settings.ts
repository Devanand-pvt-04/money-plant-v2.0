import { useSyncExternalStore } from 'react';
import { notifyLedgerChange } from './events';
import { supabase } from './supabase';

/**
 * HOME-6 settings (decision 0059), kept in the Supabase user's metadata like
 * the home currency, so every device has them, no table or migration is
 * needed, and they read from the stored session offline.
 */

export interface SafeSettings {
  /** The accounts that count as spending money; null for the default (bank, cash and wallets). */
  accounts: string[] | null;
  /** The day of the month income comes, set or confirmed by the user; null to use the detected one. */
  day: number | null;
  /** The usual income, minor units of the home currency, when the user set it. */
  amount: number | null;
  /** "My income isn't regular": forecast to month end. */
  irregular: boolean;
}

const KEY = 'safe_to_spend';
const DEFAULTS: SafeSettings = { accounts: null, day: null, amount: null, irregular: false };
let current: SafeSettings = DEFAULTS;
const listeners = new Set<() => void>();

export function safeSettings(): SafeSettings {
  return current;
}

export function applySafeSettings(metadata: unknown): void {
  const raw = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[KEY] : undefined;
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const day = typeof v.day === 'number' && Number.isInteger(v.day) && v.day >= 1 && v.day <= 31 ? v.day : null;
  const next: SafeSettings = {
    accounts: Array.isArray(v.accounts) ? v.accounts.filter((a): a is string => typeof a === 'string') : null,
    day,
    amount: typeof v.amount === 'number' && Number.isSafeInteger(v.amount) && v.amount > 0 ? v.amount : null,
    irregular: v.irregular === true,
  };
  if (JSON.stringify(next) === JSON.stringify(current)) return;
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

export function useSafeSettings(): SafeSettings {
  return useSyncExternalStore(subscribe, safeSettings, safeSettings);
}

/** Needs the network: the metadata lives on the server. */
export async function setSafeSettings(change: Partial<SafeSettings>): Promise<void> {
  const next = { ...current, ...change };
  const { error } = await supabase.auth.updateUser({ data: { [KEY]: next } });
  if (error) throw error;
  applySafeSettings({ [KEY]: next });
}

