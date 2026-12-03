import { and, eq } from 'drizzle-orm';
import {
  accounts,
  fromRemoteAccount,
  newSince,
  nextCursor,
  toRemoteAccount,
  type RemoteAccount,
} from '@money-plant/db-schema';
import { getDb } from './db';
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
  const { error } = await supabase.from('accounts').upsert(dirty.map(toRemoteAccount));
  if (error) throw error;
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

export interface SyncResult {
  pushed: number;
  pulled: number;
}

let running: Promise<SyncResult> | null = null;

/**
 * Pushes this phone's changes, then pulls everyone else's (ACC-3). Accounts
 * only for now; the other tables join in reference order as they move over
 * from v1. Concurrent calls share one run.
 */
export function syncNow(): Promise<SyncResult> {
  running ??= (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return { pushed: 0, pulled: 0 };
      const pushed = await pushAccounts();
      const pulled = await pullAccounts();
      // Screens out of view reload on their next focus only after a change, so say when one came in.
      if (pulled > 0) notifyLedgerChange();
      return { pushed, pulled };
    } finally {
      running = null;
    }
  })();
  return running;
}
