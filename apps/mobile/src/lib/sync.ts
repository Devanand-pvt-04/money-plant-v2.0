import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { and, count, eq, inArray, isNotNull, isNull, ne, notInArray, or, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { isRejection, pushWithFallback } from '@money-plant/core';
import {
  accountTypes,
  accounts,
  balanceAnchors,
  budgetCarries,
  budgets,
  deposits,
  fromRemoteAccount,
  fromRemoteAccountType,
  fromRemoteAnchor,
  fromRemoteBudget,
  fromRemoteBudgetCarry,
  fromRemoteDeposit,
  fromRemoteHolding,
  fromRemoteItemLink,
  fromRemotePersonIdentifier,
  fromRemoteRecurring,
  fromRemoteRule,
  fromRemoteSharedItem,
  fromRemoteSipConfirmation,
  fromRemoteDispute,
  disputes,
  fromRemoteGoal,
  fromRemoteGoalAside,
  goals,
  goalAsides,
  fromRemoteTransaction,
  holdings,
  itemLinks,
  newSince,
  nextCursor,
  personIdentifiers,
  postings,
  recurring,
  rules,
  sharedItems,
  sipConfirmations,
  sources,
  toRemoteAccount,
  toRemoteAccountType,
  toRemoteAnchor,
  toRemoteBudget,
  toRemoteBudgetCarry,
  toRemoteDeposit,
  toRemoteHolding,
  toRemoteItemLink,
  toRemotePersonIdentifier,
  toRemoteRecurring,
  toRemoteRule,
  toRemoteSharedItem,
  toRemoteSipConfirmation,
  toRemoteDispute,
  toRemoteGoal,
  toRemoteGoalAside,
  toTransactionPush,
  transactions,
  type RemoteAccount,
  type RemoteAccountType,
  type RemoteBalanceAnchor,
  type RemoteBudget,
  type RemoteBudgetCarry,
  type RemoteDeposit,
  type RemoteHolding,
  type RemoteItemLink,
  type RemotePersonIdentifier,
  type RemoteRecurring,
  type RemoteRule,
  type RemoteSharedItem,
  type RemoteSipConfirmation,
  type RemoteDispute,
  type RemoteGoal,
  type RemoteGoalAside,
  type RemoteTransaction,
} from '@money-plant/db-schema';
import { ensureDefaultCategories } from './categories';
import { getDb } from './db';
import { isOffline } from './errors';
import { notifyLedgerChange } from './events';
import { syncFriendLinks } from './friends';
import { loadMyIdentifiers } from './identity';
import { kvGet, kvSet } from './kv';
import { reconcileItems } from './shared';
import { supabase } from './supabase';
import { wipeLocal } from './wipe';

const ACCOUNTS_CURSOR = 'sync.accounts.cursor';
const TRANSACTIONS_CURSOR = 'sync.transactions.cursor';
const ACCOUNT_TYPES_CURSOR = 'sync.account_types.cursor';
const ANCHORS_CURSOR = 'sync.balance_anchors.cursor';
const BUDGETS_CURSOR = 'sync.budgets.cursor';
const BUDGET_CARRIES_CURSOR = 'sync.budget_carries.cursor';
const RECURRING_CURSOR = 'sync.recurring.cursor';
const RULES_CURSOR = 'sync.rules.cursor';
const DEPOSITS_CURSOR = 'sync.deposits.cursor';
const HOLDINGS_CURSOR = 'sync.holdings.cursor';
const SIP_CONFIRMATIONS_CURSOR = 'sync.sip_confirmations.cursor';
const DISPUTES_CURSOR = 'sync.disputes.cursor';
const GOALS_CURSOR = 'sync.goals.cursor';
const GOAL_ASIDES_CURSOR = 'sync.goal_asides.cursor';
const PERSON_IDENTIFIERS_CURSOR = 'sync.person_identifiers.cursor';
const SHARED_ITEMS_CURSOR = 'sync.shared_items.cursor';
const ITEM_LINKS_CURSOR = 'sync.item_links.cursor';
/** When this phone's copy was last emptied by Clear my data, here or on another phone. */
const CLEARED_KEY = 'account.cleared_at';
/** Entries the server refused, by id, with the version refused. They wait until edited, so they don't hold back the rest. */
const SET_ASIDE_KEY = 'sync.transactions.set_aside';
const PUSH_BATCH = 200;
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

/** HOME-3: changed entries the server refused, waiting on this phone until they're edited. */
export async function countSetAside(): Promise<number> {
  return Object.keys(await readSetAside()).length;
}

async function readSetAside(): Promise<Record<string, number>> {
  try {
    const parsed: unknown = JSON.parse((await kvGet(SET_ASIDE_KEY)) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * Sends entries changed on this phone, each with its postings and sources as
 * one set, through push_transactions, which checks they balance (LED-1). An
 * entry the server refuses is set aside until it is edited, so one bad entry
 * can't hold back the rest. Raw SMS text is never part of the payload.
 */
async function pushTransactions(): Promise<number> {
  const db = await getDb();
  // Entries edited or deleted on the phone since they were refused get another try.
  const stored = await readSetAside();
  const setAside: Record<string, number> = {};
  const storedIds = Object.keys(stored);
  if (storedIds.length > 0) {
    for (const row of db.select({ id: transactions.id, rev: transactions.rev, dirty: transactions.dirty }).from(transactions).where(inArray(transactions.id, storedIds)).all()) {
      if (row.dirty === 1 && row.rev === stored[row.id]) setAside[row.id] = row.rev;
    }
  }
  let pushed = 0;
  try {
    for (;;) {
      const waiting = Object.keys(setAside);
      const dirtyWhere = waiting.length > 0 ? and(eq(transactions.dirty, 1), notInArray(transactions.id, waiting)) : eq(transactions.dirty, 1);
      const dirty = db.select().from(transactions).where(dirtyWhere).limit(PUSH_BATCH).all();
      if (dirty.length === 0) return pushed;
      const ids = dirty.map((row) => row.id);
      const postingRows = db.select().from(postings).where(inArray(postings.transactionId, ids)).all();
      const sourceRows = db.select().from(sources).where(inArray(sources.transactionId, ids)).all();
      const payloadOf = (tx: (typeof dirty)[number]) =>
        toTransactionPush(
          tx,
          postingRows.filter((p) => p.transactionId === tx.id),
          sourceRows.filter((s) => s.transactionId === tx.id),
        );
      const outcome = await pushWithFallback(dirty, async (batch) => await supabase.rpc('push_transactions', { payload: batch.map(payloadOf) }), isRejection);
      for (const row of outcome.sent) {
        db.update(transactions)
          .set({ dirty: 0 })
          .where(and(eq(transactions.id, row.id), eq(transactions.rev, row.rev)))
          .run();
      }
      for (const { item } of outcome.rejected) setAside[item.id] = item.rev;
      pushed += outcome.sent.length;
      if (dirty.length < PUSH_BATCH) return pushed;
    }
  } finally {
    await kvSet(SET_ASIDE_KEY, JSON.stringify(setAside));
  }
}

/** Reads one table's rows changed since this phone's cursor, a page at a time, and moves the cursor on. */
async function pullTable<Row extends { updated_at: string }>(
  table: string,
  select: string,
  cursorKey: string,
  apply: (rows: Row[]) => void,
): Promise<number> {
  const cursor = await kvGet(cursorKey);
  let total = 0;
  let next = cursor;
  for (let offset = 0; ; offset += PULL_PAGE) {
    let query = supabase.from(table).select(select).order('updated_at', { ascending: true }).order('id');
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
  return pullTable<RemoteAccount>('accounts', '*', ACCOUNTS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: accounts.dirty }).from(accounts).where(eq(accounts.id, row.id)).get();
      // A local edit not yet pushed wins; it reaches the server on the next push.
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteAccount(row);
      db.insert(accounts).values(incoming).onConflictDoUpdate({ target: accounts.id, set: incoming }).run();
    }
  });
}

async function pullTransactions(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteTransaction>('transactions', '*, postings(*), sources(*)', TRANSACTIONS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: transactions.dirty }).from(transactions).where(eq(transactions.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteTransaction(row);
      db.transaction((t) => {
        t.insert(transactions).values(incoming.transaction).onConflictDoUpdate({ target: transactions.id, set: incoming.transaction }).run();
        // Postings are always replaced as a set together with their transaction.
        t.delete(postings).where(eq(postings.transactionId, row.id)).run();
        if (incoming.postings.length > 0) t.insert(postings).values(incoming.postings).run();
        for (const source of incoming.sources) {
          const exists = t.select({ id: sources.id }).from(sources).where(eq(sources.id, source.id)).get();
          // Keep the local raw text: the server never has it.
          if (exists) t.update(sources).set(source).where(eq(sources.id, source.id)).run();
          else t.insert(sources).values({ ...source, rawText: null }).onConflictDoNothing().run();
        }
      });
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

/** Pushes rows of a simple synced table (one row, no children), clearing dirty only for the version sent. */
async function pushSimple<Row extends { id: string; rev: number }>(
  table: string,
  rows: Row[],
  toRemote: (row: Row) => object,
  clear: (row: Row) => void,
): Promise<number> {
  if (rows.length === 0) return 0;
  const { error } = await supabase.from(table).upsert(rows.map(toRemote));
  if (error) throw error;
  rows.forEach(clear);
  return rows.length;
}

async function pushAccountTypes(): Promise<number> {
  const db = await getDb();
  return pushSimple('account_types', db.select().from(accountTypes).where(eq(accountTypes.dirty, 1)).all(), toRemoteAccountType, (row) =>
    db.update(accountTypes).set({ dirty: 0 }).where(and(eq(accountTypes.id, row.id), eq(accountTypes.rev, row.rev))).run(),
  );
}

/** Balances the bank or card reported (LED-7). Each points at its source, so they go after entries. */
async function pushAnchors(): Promise<number> {
  const db = await getDb();
  return pushSimple('balance_anchors', db.select().from(balanceAnchors).where(eq(balanceAnchors.dirty, 1)).all(), toRemoteAnchor, (row) =>
    db.update(balanceAnchors).set({ dirty: 0 }).where(and(eq(balanceAnchors.id, row.id), eq(balanceAnchors.rev, row.rev))).run(),
  );
}

async function pushBudgets(): Promise<number> {
  const db = await getDb();
  return pushSimple('budgets', db.select().from(budgets).where(eq(budgets.dirty, 1)).all(), toRemoteBudget, (row) =>
    db.update(budgets).set({ dirty: 0 }).where(and(eq(budgets.id, row.id), eq(budgets.rev, row.rev))).run(),
  );
}

async function pushBudgetCarries(): Promise<number> {
  const db = await getDb();
  return pushSimple('budget_carries', db.select().from(budgetCarries).where(eq(budgetCarries.dirty, 1)).all(), toRemoteBudgetCarry, (row) =>
    db.update(budgetCarries).set({ dirty: 0 }).where(and(eq(budgetCarries.id, row.id), eq(budgetCarries.rev, row.rev))).run(),
  );
}

async function pullAccountTypes(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteAccountType>('account_types', '*', ACCOUNT_TYPES_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: accountTypes.dirty }).from(accountTypes).where(eq(accountTypes.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteAccountType(row);
      db.insert(accountTypes).values(incoming).onConflictDoUpdate({ target: accountTypes.id, set: incoming }).run();
    }
  });
}

async function pullAnchors(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteBalanceAnchor>('balance_anchors', '*', ANCHORS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: balanceAnchors.dirty }).from(balanceAnchors).where(eq(balanceAnchors.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteAnchor(row);
      db.insert(balanceAnchors).values(incoming).onConflictDoUpdate({ target: balanceAnchors.id, set: incoming }).run();
    }
  });
}

async function pushRecurring(): Promise<number> {
  const db = await getDb();
  return pushSimple('recurring', db.select().from(recurring).where(eq(recurring.dirty, 1)).all(), toRemoteRecurring, (row) =>
    db.update(recurring).set({ dirty: 0 }).where(and(eq(recurring.id, row.id), eq(recurring.rev, row.rev))).run(),
  );
}

async function pushRules(): Promise<number> {
  const db = await getDb();
  return pushSimple('rules', db.select().from(rules).where(eq(rules.dirty, 1)).all(), toRemoteRule, (row) =>
    db.update(rules).set({ dirty: 0 }).where(and(eq(rules.id, row.id), eq(rules.rev, row.rev))).run(),
  );
}

async function pullRules(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteRule>('rules', '*', RULES_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: rules.dirty }).from(rules).where(eq(rules.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteRule(row);
      db.insert(rules).values(incoming).onConflictDoUpdate({ target: rules.id, set: incoming }).run();
    }
  });
}

async function pullBudgets(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteBudget>('budgets', '*', BUDGETS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: budgets.dirty }).from(budgets).where(eq(budgets.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteBudget(row);
      db.insert(budgets).values(incoming).onConflictDoUpdate({ target: budgets.id, set: incoming }).run();
    }
  });
}

async function pullBudgetCarries(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteBudgetCarry>('budget_carries', '*', BUDGET_CARRIES_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: budgetCarries.dirty }).from(budgetCarries).where(eq(budgetCarries.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteBudgetCarry(row);
      db.insert(budgetCarries).values(incoming).onConflictDoUpdate({ target: budgetCarries.id, set: incoming }).run();
    }
  });
}

async function pullRecurring(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteRecurring>('recurring', '*', RECURRING_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: recurring.dirty }).from(recurring).where(eq(recurring.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteRecurring(row);
      db.insert(recurring).values(incoming).onConflictDoUpdate({ target: recurring.id, set: incoming }).run();
    }
  });
}

/** NW-2, NW-6: the terms of FDs, RDs and savings schemes, one row per account. */
async function pushDeposits(): Promise<number> {
  const db = await getDb();
  return pushSimple('deposits', db.select().from(deposits).where(eq(deposits.dirty, 1)).all(), toRemoteDeposit, (row) =>
    db.update(deposits).set({ dirty: 0 }).where(and(eq(deposits.id, row.id), eq(deposits.rev, row.rev))).run(),
  );
}

/** NW-3, NW-5, NW-6: what a fund, demat or NPS account holds, from its statement. */
async function pushHoldings(): Promise<number> {
  const db = await getDb();
  return pushSimple('holdings', db.select().from(holdings).where(eq(holdings.dirty, 1)).all(), toRemoteHolding, (row) =>
    db.update(holdings).set({ dirty: 0 }).where(and(eq(holdings.id, row.id), eq(holdings.rev, row.rev))).run(),
  );
}

/** Decision 0054: SIP orders the user confirmed. They point at entries and fund accounts, so they go after both. */
async function pushSipConfirmations(): Promise<number> {
  const db = await getDb();
  // One whose entry hasn't reached the server yet (set aside, or new since) waits for it, so it never fails the run.
  const waiting = new Set(db.select({ id: transactions.id }).from(transactions).where(eq(transactions.dirty, 1)).all().map((row) => row.id));
  const rows = db.select().from(sipConfirmations).where(eq(sipConfirmations.dirty, 1)).all().filter((row) => !waiting.has(row.transactionId));
  return pushSimple('sip_confirmations', rows, toRemoteSipConfirmation, (row) =>
    db.update(sipConfirmations).set({ dirty: 0 }).where(and(eq(sipConfirmations.id, row.id), eq(sipConfirmations.rev, row.rev))).run(),
  );
}

async function pullSipConfirmations(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteSipConfirmation>('sip_confirmations', '*', SIP_CONFIRMATIONS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: sipConfirmations.dirty }).from(sipConfirmations).where(eq(sipConfirmations.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteSipConfirmation(row);
      db.insert(sipConfirmations).values(incoming).onConflictDoUpdate({ target: sipConfirmations.id, set: incoming }).run();
    }
  });
}

/** HOME-7 (decision 0064): disputes point at entries, so they go after them. */
async function pushDisputes(): Promise<number> {
  const db = await getDb();
  const waiting = new Set(db.select({ id: transactions.id }).from(transactions).where(eq(transactions.dirty, 1)).all().map((row) => row.id));
  const rows = db.select().from(disputes).where(eq(disputes.dirty, 1)).all().filter((row) => !waiting.has(row.transactionId));
  return pushSimple('disputes', rows, toRemoteDispute, (row) =>
    db.update(disputes).set({ dirty: 0 }).where(and(eq(disputes.id, row.id), eq(disputes.rev, row.rev))).run(),
  );
}

async function pullDisputes(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteDispute>('disputes', '*', DISPUTES_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: disputes.dirty }).from(disputes).where(eq(disputes.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteDispute(row);
      db.insert(disputes).values(incoming).onConflictDoUpdate({ target: disputes.id, set: incoming }).run();
    }
  });
}

/** BUD-7 (decision 0064): goals point at accounts, set-asides at goals, so they go in that order. */
async function pushGoals(): Promise<number> {
  const db = await getDb();
  const rows = db.select().from(goals).where(eq(goals.dirty, 1)).all();
  return pushSimple('goals', rows, toRemoteGoal, (row) => db.update(goals).set({ dirty: 0 }).where(and(eq(goals.id, row.id), eq(goals.rev, row.rev))).run());
}

async function pushGoalAsides(): Promise<number> {
  const db = await getDb();
  const waiting = new Set(db.select({ id: goals.id }).from(goals).where(eq(goals.dirty, 1)).all().map((row) => row.id));
  const rows = db.select().from(goalAsides).where(eq(goalAsides.dirty, 1)).all().filter((row) => !waiting.has(row.goalId));
  return pushSimple('goal_asides', rows, toRemoteGoalAside, (row) =>
    db.update(goalAsides).set({ dirty: 0 }).where(and(eq(goalAsides.id, row.id), eq(goalAsides.rev, row.rev))).run(),
  );
}

async function pullGoals(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteGoal>('goals', '*', GOALS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: goals.dirty }).from(goals).where(eq(goals.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteGoal(row);
      db.insert(goals).values(incoming).onConflictDoUpdate({ target: goals.id, set: incoming }).run();
    }
  });
}

async function pullGoalAsides(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteGoalAside>('goal_asides', '*', GOAL_ASIDES_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: goalAsides.dirty }).from(goalAsides).where(eq(goalAsides.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteGoalAside(row);
      db.insert(goalAsides).values(incoming).onConflictDoUpdate({ target: goalAsides.id, set: incoming }).run();
    }
  });
}

async function pullDeposits(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteDeposit>('deposits', '*', DEPOSITS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: deposits.dirty }).from(deposits).where(eq(deposits.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteDeposit(row);
      db.insert(deposits).values(incoming).onConflictDoUpdate({ target: deposits.id, set: incoming }).run();
    }
  });
}

async function pushPersonIdentifiers(): Promise<number> {
  const db = await getDb();
  return pushSimple('person_identifiers', db.select().from(personIdentifiers).where(eq(personIdentifiers.dirty, 1)).all(), toRemotePersonIdentifier, (row) =>
    db.update(personIdentifiers).set({ dirty: 0 }).where(and(eq(personIdentifiers.id, row.id), eq(personIdentifiers.rev, row.rev))).run(),
  );
}

/**
 * Decision 0026: items this user created go up as rows. An answer to a
 * friend's share goes through answer_shared_item, which writes only the answer.
 */
async function pushSharedItems(me: string): Promise<number> {
  const db = await getDb();
  const owned = db.select().from(sharedItems).where(and(eq(sharedItems.dirty, 1), eq(sharedItems.userId, me))).all();
  let pushed = await pushSimple('shared_items', owned, toRemoteSharedItem, (row) =>
    db.update(sharedItems).set({ dirty: 0 }).where(and(eq(sharedItems.id, row.id), eq(sharedItems.rev, row.rev))).run(),
  );
  const answers = db.select().from(sharedItems).where(and(isNotNull(sharedItems.myAnswer), ne(sharedItems.userId, me))).all();
  for (const row of answers) {
    const { error } = await supabase.rpc('answer_shared_item', { p_id: row.id, p_accept: row.myAnswer === 'accepted' });
    // The friend removed it or moved it to someone else meanwhile: reconcileItems undoes this side.
    if (error?.code === '42501') {
      db.update(sharedItems).set({ myAnswer: null, deletedAt: new Date().toISOString() }).where(eq(sharedItems.id, row.id)).run();
      continue;
    }
    if (error) throw error;
    db.update(sharedItems)
      .set({ myAnswer: null, answer: row.myAnswer })
      .where(and(eq(sharedItems.id, row.id), eq(sharedItems.myAnswer, row.myAnswer!)))
      .run();
    pushed++;
  }
  return pushed;
}

async function pushItemLinks(): Promise<number> {
  const db = await getDb();
  return pushSimple('item_links', db.select().from(itemLinks).where(eq(itemLinks.dirty, 1)).all(), toRemoteItemLink, (row) =>
    db.update(itemLinks).set({ dirty: 0 }).where(and(eq(itemLinks.id, row.id), eq(itemLinks.rev, row.rev))).run(),
  );
}

async function pullPersonIdentifiers(): Promise<number> {
  const db = await getDb();
  return pullTable<RemotePersonIdentifier>('person_identifiers', '*', PERSON_IDENTIFIERS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: personIdentifiers.dirty }).from(personIdentifiers).where(eq(personIdentifiers.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemotePersonIdentifier(row);
      db.insert(personIdentifiers).values(incoming).onConflictDoUpdate({ target: personIdentifiers.id, set: incoming }).run();
    }
  });
}

async function pullHoldings(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteHolding>('holdings', '*', HOLDINGS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: holdings.dirty }).from(holdings).where(eq(holdings.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteHolding(row);
      db.insert(holdings).values(incoming).onConflictDoUpdate({ target: holdings.id, set: incoming }).run();
    }
  });
}

/** Both this user's items and friends' items with them (row-level security decides which). */
async function pullSharedItems(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteSharedItem>('shared_items', '*', SHARED_ITEMS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: sharedItems.dirty, myAnswer: sharedItems.myAnswer }).from(sharedItems).where(eq(sharedItems.id, row.id)).get();
      // An edit or an answer not yet sent wins.
      if (local?.dirty === 1 || local?.myAnswer) continue;
      const incoming = fromRemoteSharedItem(row);
      db.insert(sharedItems).values(incoming).onConflictDoUpdate({ target: sharedItems.id, set: incoming }).run();
    }
  });
}

async function pullItemLinks(): Promise<number> {
  const db = await getDb();
  return pullTable<RemoteItemLink>('item_links', '*', ITEM_LINKS_CURSOR, (rows) => {
    for (const row of rows) {
      const local = db.select({ dirty: itemLinks.dirty }).from(itemLinks).where(eq(itemLinks.id, row.id)).get();
      if (local?.dirty === 1) continue;
      const incoming = fromRemoteItemLink(row);
      db.insert(itemLinks).values(incoming).onConflictDoUpdate({ target: itemLinks.id, set: incoming }).run();
    }
  });
}

/**
 * A friend's item moved to someone else (a new email) is hidden from this
 * user by the server, so its change never comes down in the pull. Any of
 * their items on the phone the server no longer shows is marked gone here;
 * reconcileItems then undoes what this user's ledger has for it.
 */
async function dropHiddenItems(me: string): Promise<number> {
  const db = await getDb();
  const local = db
    .select({ id: sharedItems.id })
    .from(sharedItems)
    .where(and(ne(sharedItems.userId, me), isNull(sharedItems.deletedAt), isNull(sharedItems.myAnswer)))
    .all();
  if (local.length === 0) return 0;
  const visible = new Set<string>();
  for (let offset = 0; ; offset += PULL_PAGE) {
    const { data, error } = await supabase
      .from('shared_items')
      .select('id')
      .neq('user_id', me)
      .is('deleted_at', null)
      .order('id')
      .range(offset, offset + PULL_PAGE - 1);
    if (error) throw error;
    for (const row of (data ?? []) as { id: string }[]) visible.add(row.id);
    if ((data ?? []).length < PULL_PAGE) break;
  }
  const hidden = local.filter((r) => !visible.has(r.id)).map((r) => r.id);
  if (hidden.length > 0) db.update(sharedItems).set({ deletedAt: new Date().toISOString() }).where(inArray(sharedItems.id, hidden)).run();
  return hidden.length;
}

/** Changes on this phone not yet sent: dirty rows in every synced table, and answers to friends' items. */
export async function countWaiting(): Promise<number> {
  const db = await getDb();
  const dirtyIn = (table: SQLiteTable, where: SQL | undefined) => db.select({ n: count() }).from(table).where(where).get()?.n ?? 0;
  return (
    dirtyIn(accountTypes, eq(accountTypes.dirty, 1)) +
    dirtyIn(accounts, eq(accounts.dirty, 1)) +
    dirtyIn(rules, eq(rules.dirty, 1)) +
    dirtyIn(transactions, eq(transactions.dirty, 1)) +
    dirtyIn(balanceAnchors, eq(balanceAnchors.dirty, 1)) +
    dirtyIn(budgets, eq(budgets.dirty, 1)) +
    dirtyIn(budgetCarries, eq(budgetCarries.dirty, 1)) +
    dirtyIn(recurring, eq(recurring.dirty, 1)) +
    dirtyIn(personIdentifiers, eq(personIdentifiers.dirty, 1)) +
    dirtyIn(sharedItems, or(eq(sharedItems.dirty, 1), isNotNull(sharedItems.myAnswer))) +
    dirtyIn(itemLinks, eq(itemLinks.dirty, 1)) +
    dirtyIn(deposits, eq(deposits.dirty, 1)) +
    dirtyIn(holdings, eq(holdings.dirty, 1)) +
    dirtyIn(sipConfirmations, eq(sipConfirmations.dirty, 1)) +
    dirtyIn(disputes, eq(disputes.dirty, 1)) +
    dirtyIn(goals, eq(goals.dirty, 1)) +
    dirtyIn(goalAsides, eq(goalAsides.dirty, 1))
  );
}

export interface SyncResult {
  pushed: number;
  pulled: number;
}

let running: Promise<SyncResult> | null = null;
let held = false;

/**
 * Runs `work` with sync stopped: a sync already running finishes first, and
 * none starts until `work` is done. Deleting the account uses it, so nothing
 * on the phone is pushed back while the server copy is being deleted.
 */
export async function holdSync<T>(work: () => Promise<T>): Promise<T> {
  held = true;
  try {
    await running?.catch(() => {});
    return await work();
  } finally {
    held = false;
  }
}

/** Notes that this phone's copy is from after the clear at `at`, so it is not emptied again. */
export async function recordClear(at: string): Promise<void> {
  await kvSet(CLEARED_KEY, at);
}

/**
 * ACC-7 on the user's other phones: Clear my data stamps the user's
 * metadata, and a phone whose copy is older than the stamp empties itself
 * before it could push old rows back. A phone that has never synced has
 * nothing old to empty.
 */
async function wipeIfClearedElsewhere(clearedAt: unknown): Promise<void> {
  if (typeof clearedAt !== 'string') return;
  const local = await kvGet(CLEARED_KEY);
  if (local !== null && local >= clearedAt) return;
  if (local === null && (await kvGet(ACCOUNTS_CURSOR)) === null) return recordClear(clearedAt);
  await wipeLocal({ keepSession: true });
  await recordClear(clearedAt);
  notifyLedgerChange();
}

/**
 * Pushes this phone's changes, then pulls everyone else's (ACC-3). Account
 * types, accounts, category rules, entries, balance checks, budgets,
 * recurring payments, deposits, holdings, SIP confirmations, disputes, goals and set-asides, people's identifiers, shared items
 * and item links for now; the other tables join in reference order as they move over from v1.
 * Concurrent calls share one run. A failure still reaches the caller;
 * offline, a retry is also scheduled.
 */
export function syncNow(): Promise<SyncResult> {
  running ??= (async () => {
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      // Offline with an expired token: the session can't be refreshed yet, which is being offline, not signed out.
      if (!data.session && sessionError && isOffline(sessionError)) throw sessionError;
      if (!data.session || held) return { pushed: 0, pulled: 0 };
      const me = data.session.user.id;
      await wipeIfClearedElsewhere(data.session.user.user_metadata?.data_cleared_at);
      await ensureDefaultCategories();
      // Reference order: accounts point at account types; rules, entries, budgets, recurring payments, deposits,
      // holdings and identifiers at accounts; balance checks at entries' sources; item links at items, people and entries.
      const pushed =
        (await pushAccountTypes()) +
        (await pushAccounts()) +
        (await pushRules()) +
        (await pushTransactions()) +
        (await pushAnchors()) +
        (await pushBudgets()) +
        (await pushBudgetCarries()) +
        (await pushRecurring()) +
        (await pushDeposits()) +
        (await pushHoldings()) +
        (await pushSipConfirmations()) +
        (await pushDisputes()) +
        (await pushGoals()) +
        (await pushGoalAsides()) +
        (await pushPersonIdentifiers()) +
        (await pushSharedItems(me)) +
        (await pushItemLinks());
      const pulled =
        (await pullAccountTypes()) +
        (await pullAccounts()) +
        (await pullRules()) +
        (await pullTransactions()) +
        (await pullAnchors()) +
        (await pullBudgets()) +
        (await pullBudgetCarries()) +
        (await pullRecurring()) +
        (await pullDeposits()) +
        (await pullHoldings()) +
        (await pullSipConfirmations()) +
        (await pullDisputes()) +
        (await pullGoals()) +
        (await pullGoalAsides()) +
        (await pullPersonIdentifiers()) +
        (await pullSharedItems()) +
        (await dropHiddenItems(me)) +
        (await pullItemLinks());
      // ACC-9: friends' links become people. Best effort: a failure here never stops the ledger sync.
      await syncFriendLinks().catch(() => {});
      // Decision 0025: the user's own identifiers, cached for capture to tell self-transfers apart.
      await loadMyIdentifiers(me).catch(() => {});
      // Decision 0026: entries follow what changed on items (a new amount, a removal, an answer).
      const reconciled = await reconcileItems().catch(() => 0);
      // What reconciling changed goes up in a run of its own, once this one has finished.
      if (reconciled > 0) setTimeout(() => void syncNow().catch(() => {}), 0);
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
