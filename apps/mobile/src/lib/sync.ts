import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { and, count, eq } from 'drizzle-orm';
import {
  accounts,
  fromRemoteAccount,
  newSince,
  nextCursor,
  toRemoteAccount,
  type RemoteAccount,
} from '@money-plant/db-schema';
import { ensureDefaultCategories } from './categories';
import { getDb } from './db';
import { isOffline } from './errors';
import { notifyLedgerChange } from './events';
import { kvGet, kvSet } from './kv';
import { supabase } from './supabase';

const ACCOUNTS_CURSOR = 'sync.accounts.cursor';
const PULL_PAGE = 500;

/** Sends accounts changed on this phone. The server stamps updated_at; last writer wins (ACC-3). */
async function pushAccounts(): Promise<number> {
  const db = await getDb();
  const dirty = db.select().from(accounts).where(eq(accounts.dirty, 1)).all();
  if (dirty.length === 0) return 0;
  // Default categories this phone seeded but never synced may already exist on the server,
  // renamed or moved on another phone. Insert those only if missing, so the other phone's edits win.
  const seeded = dirty.filter((row) => row.type === 'category' && row.updatedAt === null && row.categoryKey !== null);
  const edited = dirty.filter((row) => !seeded.includes(row));
  if (seeded.length > 0) {
    const { error } = await supabase.from('accounts').upsert(seeded.map(toRemoteAccount), { ignoreDuplicates: true });
    if (error) throw error;
  }
  if (edited.length > 0) {
    const { error } = await supabase.from('accounts').upsert(edited.map(toRemoteAccount));
    if (error) throw error;
  }
  // Only clear rows unchanged since they were read; an edit may have come in meanwhile.
  for (const row of dirty) {
    db.update(accounts).set({ dirty: 0 }).where(and(eq(accounts.id, row.id), eq(accounts.rev, row.rev))).run();
  }
  return dirty.length;
}

/** Reads one table's rows changed since this phone's cursor, a page at a time, and moves the cursor on. */
async function pullTable<Row extends { updated_at: string }>(
  table: string,
  cursorKey: string,
  apply: (rows: Row[]) => void,
): Promise<number> {
  const cursor = await kvGet(cursorKey);
  let total = 0;
  let next = cursor;
  for (let offset = 0; ; offset += PULL_PAGE) {
    let query = supabase.from(table).select('*').order('updated_at', { ascending: true }).order('id');
    // gte, not gt: rows written in one statement share a timestamp. Applying a row twice is harmless.
    if (cursor) query = query.gte('updated_at', cursor);
    const { data, error } = await query.range(offset, offset + PULL_PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Row[];
    apply(rows);
    total += newSince(rows, cursor);
    next = nextCursor(rows, next);
    if (rows.length < PULL_PAGE) break;
  }
  if (next && next !== cursor) await kvSet(cursorKey, next);
  return total;
}

async function pullAccounts(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteAccount>('accounts', ACCOUNTS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: accounts.dirty }).from(accounts).where(eq(accounts.id, row.id)).get();
      // A local edit not yet pushed wins; it reaches the server on the next push.
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteAccount(row);
      db.insert(accounts).values(incoming).onConflictDoUpdate({ target: accounts.id, set: incoming }).run();
    }
  });
}

/**
 * Decision 0035: every change is saved on the phone first and marked dirty, so
 * the dirty rows are the queue of changes waiting to go up. Offline, sync is
 * tried again on a timer that backs off, while the app is open, and at once
 * when the app comes back to the front. Screens show "Offline" and how many
 * changes are waiting instead of a failure.
 */
const RETRY_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
let offline = false;
let retryStep = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const statusListeners = new Set<() => void>();

function setOffline(next: boolean): void {
  if (offline === next) return;
  offline = next;
  for (const listener of statusListeners) listener();
}

function clearRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

function scheduleRetry(): void {
  if (retryTimer || AppState.currentState !== 'active') return;
  const delay = RETRY_MS[Math.min(retryStep, RETRY_MS.length - 1)]!;
  retryStep++;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    syncNow().catch(() => {});
  }, delay);
}

AppState.addEventListener('change', (state) => {
  if (state !== 'active') return clearRetry();
  // Back in front while offline: try at once, then back off from the start again.
  if (!offline) return;
  retryStep = 0;
  syncNow().catch(() => {});
});

/** True while the last sync couldn't reach the server; re-renders when that changes. */
export function useSyncOffline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => offline,
  );
}

/** Changes on this phone not yet sent: dirty rows in every synced table. */
export async function countWaiting(): Promise<number> {
  const db = await getDb();
  return db.select({ n: count() }).from(accounts).where(eq(accounts.dirty, 1)).get()?.n ?? 0;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
}

let running: Promise<SyncResult> | null = null;

/**
 * Pushes this phone's changes, then pulls everyone else's (ACC-3). Accounts
 * only for now; the other tables join in reference order as they move over
 * from v1. Concurrent calls share one run. A failure still reaches the
 * caller; offline, a retry is also scheduled.
 */
export function syncNow(): Promise<SyncResult> {
  running ??= (async () => {
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      // Offline with an expired token: the session can't be refreshed yet, which is being offline, not signed out.
      if (!data.session && sessionError && isOffline(sessionError)) throw sessionError;
      if (!data.session) return { pushed: 0, pulled: 0 };
      await ensureDefaultCategories();
      const pushed = await pushAccounts();
      const pulled = await pullAccounts();
      // Screens out of view reload on their next focus only after a change, so say when one came in.
      if (pulled > 0) notifyLedgerChange();
      clearRetry();
      retryStep = 0;
      setOffline(false);
      return { pushed, pulled };
    } catch (e) {
      if (isOffline(e)) {
        setOffline(true);
        scheduleRetry();
      } else {
        setOffline(false);
      }
      throw e;
    } finally {
      running = null;
    }
  })();
  return running;
}
