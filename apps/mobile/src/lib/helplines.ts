import { kvGet, kvSet } from './kv';
import { supabase } from './supabase';

/**
 * HOME-7 (decision 0064): each account's bank helpline, typed once by the
 * user, so the app never names a bank. Kept in the user's metadata under
 * `helplines` so every phone has it, and on this phone too, so a number
 * saved offline in the middle of a fraud still works.
 */

const KEY = 'helplines';
const LOCAL = 'helplines.local';

type Helplines = Record<string, string>;

function clean(value: unknown): Helplines {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
}

async function local(): Promise<Helplines> {
  try {
    return clean(JSON.parse((await kvGet(LOCAL)) ?? '{}'));
  } catch {
    return {};
  }
}

export async function helplines(): Promise<Helplines> {
  const { data } = await supabase.auth.getSession();
  return { ...clean(data.session?.user.user_metadata?.[KEY]), ...(await local()) };
}

/** Digits, spaces, + and - only, as a dialer takes them. */
export function cleanPhone(text: string): string {
  return text.replace(/[^\d+\- ]/g, '').trim().slice(0, 20);
}

export async function setHelpline(accountId: string, phone: string): Promise<void> {
  const next = { ...(await helplines()) };
  const number = cleanPhone(phone);
  if (number) next[accountId] = number;
  else delete next[accountId];
  await kvSet(LOCAL, JSON.stringify(next));
  // Best effort: offline, it reaches the other phones on a later save.
  await supabase.auth.updateUser({ data: { [KEY]: next } }).catch(() => {});
}
