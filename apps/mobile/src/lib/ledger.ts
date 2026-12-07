import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { CategoryLook } from '@money-plant/categoriser';
import { DEFAULT_CURRENCY, paise, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { accounts, balanceRefs, captureLog, postings, transactions, type LocalAccount } from '@money-plant/db-schema';
import type { LedgerTransaction } from '@money-plant/matcher';
import { getDb } from './db';
import { notifyLedgerChange } from './events';
import { loadTransactions, rebaseOpening, SqliteLedgerStore } from './ledger-store';

/** Accounts the user owns, as opposed to categories and people, which are accounts too. */
export const OWN_TYPES: AccountType[] = ['bank', 'cash', 'wallet', 'credit_card', 'loan', 'fd', 'rd', 'mutual_fund', 'stock', 'nps', 'savings_scheme', 'custom'];

export interface AccountBalance {
  account: LocalAccount;
  /** Opening balance plus every posting, never a stored total, in the account's currency. */
  balance: Paise;
}

/** The user's own accounts with their balances, worked out in one query (NW-1). */
export async function listAccountBalances(): Promise<AccountBalance[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(accounts)
    .where(and(isNull(accounts.deletedAt), inArray(accounts.type, OWN_TYPES)))
    .orderBy(asc(accounts.name))
    .all();
  if (rows.length === 0) return [];
  const sums = db
    .select({ accountId: postings.accountId, total: sql<number>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, rows.map((row) => row.id)), isNull(transactions.deletedAt)))
    .groupBy(postings.accountId)
    .all();
  const totals = new Map(sums.map((s) => [s.accountId, Number(s.total)]));
  return rows.map((account) => ({ account, balance: paise(account.openingBalancePaise + (totals.get(account.id) ?? 0)) }));
}

export interface TransactionRow {
  tx: LedgerTransaction;
  /** The category the entry counts toward, as "Food › Lunch" (CAT-5), with what its icon needs. */
  category: { id: string; name: string; look: CategoryLook } | null;
  /** The postings on the user's own accounts, for display. */
  legs: { accountId: string; accountName: string; amount: Paise; currency: CurrencyCode }[];
}

async function withLegs(txs: LedgerTransaction[]): Promise<TransactionRow[]> {
  if (txs.length === 0) return [];
  const db = await getDb();
  const ids = [...new Set(txs.flatMap((tx) => tx.postings.map((p) => p.accountId)))];
  const touched = db.select().from(accounts).where(inArray(accounts.id, ids)).all();
  const parentIds = [...new Set(touched.flatMap((a) => (a.parentId ? [a.parentId] : [])))];
  const parents = parentIds.length > 0 ? db.select().from(accounts).where(inArray(accounts.id, parentIds)).all() : [];
  const byId = new Map([...touched, ...parents].map((a) => [a.id, a]));
  const own = new Set<string>(OWN_TYPES);
  return txs.map((tx) => {
    const categoryLeg = tx.kind === 'transfer' ? undefined : tx.postings.find((p) => byId.get(p.accountId)?.type === 'category');
    const category = categoryLeg ? byId.get(categoryLeg.accountId) : undefined;
    const parent = category?.parentId ? byId.get(category.parentId) : undefined;
    return {
      tx,
      category: category
        ? {
            id: category.id,
            name: parent ? `${parent.name} › ${category.name}` : category.name,
            look: {
              key: category.categoryKey,
              name: category.name,
              icon: category.icon,
              parent: parent ? { key: parent.categoryKey, name: parent.name, icon: parent.icon } : null,
            },
          }
        : null,
      legs: tx.postings
        .filter((p) => own.has(byId.get(p.accountId)?.type ?? 'category'))
        .map((p) => ({
          accountId: p.accountId,
          accountName: byId.get(p.accountId)?.name ?? 'Unknown account',
          amount: p.amount,
          currency: p.currency ?? DEFAULT_CURRENCY,
        })),
    };
  });
}

/**
 * Entries newest first between `from` (inclusive) and `to` (exclusive), as
 * ISO times. Screens always ask for a range, so a month is complete and
 * nothing loads the whole ledger (HOME-2).
 */
export async function listTransactions(range: { from: string; to: string }): Promise<TransactionRow[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), gte(transactions.occurredAt, range.from), lt(transactions.occurredAt, range.to)))
    .orderBy(desc(transactions.occurredAt))
    .all();
  return withLegs(loadTransactions(db, rows));
}

export async function getTransaction(id: string): Promise<TransactionRow | null> {
  const db = await getDb();
  const row = db.select().from(transactions).where(and(eq(transactions.id, id), isNull(transactions.deletedAt))).get();
  if (!row) return null;
  const [result] = await withLegs(loadTransactions(db, [row]));
  return result ?? null;
}

/** LED-8: a soft delete. The sources stay, so reading the same message again never brings the entry back. */
export async function deleteTransaction(id: string): Promise<void> {
  const db = await getDb();
  const accountIds = db.select({ id: postings.accountId }).from(postings).where(eq(postings.transactionId, id)).all();
  db.update(transactions)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${transactions.rev} + 1` })
    .where(eq(transactions.id, id))
    .run();
  for (const { id: accountId } of accountIds) rebaseOpening(db, accountId);
  notifyLedgerChange();
}

/**
 * Accounts made before balance references existed, or synced from another
 * phone, get one from their opening balance, so SMS read later for earlier
 * dates keep today's balance right (NW-1). Accounts with postings already
 * have their history and are left alone.
 */
export async function ensureBalanceRefs(): Promise<void> {
  const db = await getDb();
  const missing = db
    .select()
    .from(accounts)
    .where(
      and(
        isNull(accounts.deletedAt),
        inArray(accounts.type, OWN_TYPES),
        notInArray(accounts.id, db.select({ id: balanceRefs.accountId }).from(balanceRefs)),
        notInArray(accounts.id, db.select({ id: postings.accountId }).from(postings)),
      ),
    )
    .all();
  const store = new SqliteLedgerStore(db);
  for (const account of missing) {
    await store.setBalanceRef(account.id, { kind: 'user', balance: paise(account.openingBalancePaise), at: account.createdAt });
  }
}

/** CAP-8: what the app made of the messages it looked at, and the ones it couldn't read. */
export async function captureStats(): Promise<{
  failures: { fingerprint: string; sender: string; receivedAt: string; rawText: string | null; reason: string | null }[];
  /** When the newest message the app looked at arrived, or null when none has. */
  lastReceivedAt: string | null;
}> {
  const db = await getDb();
  const failures = db
    .select({ fingerprint: captureLog.fingerprint, sender: captureLog.sender, receivedAt: captureLog.receivedAt, rawText: captureLog.rawText, reason: captureLog.reason })
    .from(captureLog)
    .where(eq(captureLog.status, 'failed'))
    .orderBy(desc(captureLog.receivedAt))
    .limit(50)
    .all();
  const last = db.select({ at: sql<string | null>`max(${captureLog.receivedAt})` }).from(captureLog).get();
  return { failures, lastReceivedAt: last?.at ?? null };
}

/** LED-6: entries waiting for a look in Review. */
export async function countPending(): Promise<number> {
  const db = await getDb();
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.status, 'pending')))
    .get();
  return Number(row?.n ?? 0);
}

/** LED-6: every entry waiting in Review, newest first. Only pending ones load, never the whole ledger. */
export async function listPending(): Promise<TransactionRow[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.status, 'pending')))
    .orderBy(desc(transactions.occurredAt))
    .all();
  return withLegs(loadTransactions(db, rows));
}
