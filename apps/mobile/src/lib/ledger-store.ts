import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { ANY_CURRENCY_TYPES, DEFAULT_CURRENCY, paise, type Paise } from '@money-plant/core';
import { accounts, balanceRefs, postings, sources, transactions } from '@money-plant/db-schema';
import { checkTransaction, type LedgerSource, type LedgerTransaction, type ReviewReason, type SourceKind, type UserSetField } from '@money-plant/matcher';
import type { CategoryReason } from '@money-plant/categoriser';
import type { Database } from './db';

const now = () => new Date().toISOString();

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/** Reads full transactions (postings and sources) for a set of rows. */
export function loadTransactions(db: Database, rows: (typeof transactions.$inferSelect)[]): LedgerTransaction[] {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const postingRows = db.select().from(postings).where(inArray(postings.transactionId, ids)).all();
  const sourceRows = db.select().from(sources).where(inArray(sources.transactionId, ids)).all();
  // Grouped once, so loading n entries stays linear instead of scanning every posting per entry.
  const postingsOf = groupBy(postingRows, (p) => p.transactionId);
  const sourcesOf = groupBy(sourceRows, (s) => s.transactionId);
  return rows.map((row) => ({
    id: row.id,
    occurredAt: row.occurredAt,
    counterparty: row.counterparty,
    kind: row.kind,
    status: row.status,
    confidence: row.confidence,
    reviewReason: row.reviewReason as ReviewReason | null,
    categoryReason: row.categoryReason as CategoryReason | null,
    categoryRuleId: row.categoryRuleId,
    userSetFields: JSON.parse(row.userSetFields) as UserSetField[],
    note: row.note,
    splitGroupId: row.splitGroupId,
    postings: (postingsOf.get(row.id) ?? []).map((p) => ({ id: p.id, accountId: p.accountId, amount: paise(p.amountPaise), currency: p.currency })),
    sources: (sourcesOf.get(row.id) ?? []).map(
      (s): LedgerSource => ({
        id: s.id,
        kind: s.kind as SourceKind,
        sender: s.sender,
        externalRef: s.externalRef,
        fingerprint: s.fingerprint,
        parsedFields: JSON.parse(s.parsedFields) as Record<string, unknown>,
        receivedAt: s.receivedAt,
        confidence: s.confidence,
        rawText: s.rawText,
      }),
    ),
  }));
}


/**
 * Postings made without a currency take the currency of the user's own
 * account in the entry, so an entry on a dollar account is in dollars
 * throughout (decision 0017). Postings that name a currency keep it.
 */
function withCurrencies(db: Database, tx: LedgerTransaction): LedgerTransaction {
  if (tx.postings.every((p) => p.currency)) return tx;
  const rows = db
    .select({ id: accounts.id, type: accounts.type, currency: accounts.currency })
    .from(accounts)
    .where(inArray(accounts.id, [...new Set(tx.postings.map((p) => p.accountId))]))
    .all();
  const ownCurrency = new Map(rows.filter((a) => !ANY_CURRENCY_TYPES.has(a.type)).map((a) => [a.id, a.currency]));
  const own = tx.postings.find((p) => ownCurrency.has(p.accountId));
  const fallback = own ? (own.currency ?? ownCurrency.get(own.accountId)!) : DEFAULT_CURRENCY;
  return { ...tx, postings: tx.postings.map((p) => (p.currency ? p : { ...p, currency: ownCurrency.get(p.accountId) ?? fallback })) };
}

/**
 * Writes a transaction with exactly these postings and sources, and marks it
 * for sync. It refuses one whose postings don't sum to zero in each currency
 * or that has no source (LED-1).
 */
export function writeTransaction(db: Database, written: LedgerTransaction): void {
  const tx = withCurrencies(db, written);
  const problem = checkTransaction(tx);
  if (problem) throw new Error(`Refusing to save transaction ${tx.id}: ${problem}`);
  const createdAt = now();
  const fields = {
    occurredAt: tx.occurredAt,
    counterparty: tx.counterparty,
    kind: tx.kind,
    status: tx.status,
    confidence: tx.confidence,
    reviewReason: tx.reviewReason,
    categoryReason: tx.categoryReason,
    categoryRuleId: tx.categoryRuleId,
    userSetFields: JSON.stringify(tx.userSetFields),
    note: tx.note,
  };
  db.transaction((t) => {
    t.insert(transactions)
      .values({ id: tx.id, ...fields, splitGroupId: tx.splitGroupId ?? null, createdAt, dirty: 1 })
      .onConflictDoUpdate({
        target: transactions.id,
        set: {
          ...fields,
          ...(tx.splitGroupId !== undefined ? { splitGroupId: tx.splitGroupId } : {}),
          dirty: 1,
          rev: sql`${transactions.rev} + 1`,
        },
      })
      .run();
    // Postings are always replaced as a set.
    t.delete(postings).where(eq(postings.transactionId, tx.id)).run();
    t.insert(postings)
      .values(tx.postings.map((p) => ({ id: p.id, transactionId: tx.id, accountId: p.accountId, amountPaise: p.amount, currency: p.currency ?? DEFAULT_CURRENCY, createdAt })))
      .run();
    for (const s of tx.sources) {
      const values = {
        transactionId: tx.id,
        kind: s.kind,
        sender: s.sender,
        externalRef: s.externalRef,
        fingerprint: s.fingerprint,
        parsedFields: JSON.stringify(s.parsedFields),
        receivedAt: s.receivedAt,
        confidence: s.confidence,
      };
      t.insert(sources)
        .values({ id: s.id, ...values, rawText: s.rawText, createdAt })
        .onConflictDoUpdate({ target: sources.id, set: values })
        .run();
    }
  });
}

/**
 * Sets what an account's opening balance is worked out from: a balance the
 * user typed (`user`) or the earliest one the bank reported (`anchor`), true
 * at `at`. Call rebaseOpening after it.
 */
export function setBalanceRef(db: Database, accountId: string, ref: { kind: 'user' | 'anchor'; balance: Paise; at: string }): void {
  const values = { kind: ref.kind, balancePaise: ref.balance, at: ref.at };
  db.insert(balanceRefs).values({ accountId, ...values }).onConflictDoUpdate({ target: balanceRefs.accountId, set: values }).run();
}

/** The account's balance reference, or null when it has none yet. */
export function getBalanceRef(db: Database, accountId: string): { kind: 'user' | 'anchor'; balance: Paise; at: string } | null {
  const row = db.select().from(balanceRefs).where(eq(balanceRefs.accountId, accountId)).get();
  return row ? { kind: row.kind, balance: paise(row.balancePaise), at: row.at } : null;
}

/**
 * Keeps the balance the user typed for an account true at the moment they
 * typed it: an entry dated before that moment moves the opening balance the
 * other way, so today's balance is still the opening balance plus every
 * posting, and the typed balance still holds (NW-1).
 */
export function rebaseOpening(db: Database, accountId: string): void {
  const ref = db.select().from(balanceRefs).where(eq(balanceRefs.accountId, accountId)).get();
  if (!ref) return;
  const row = db
    .select({ total: sql<number>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(eq(postings.accountId, accountId), isNull(transactions.deletedAt), lte(transactions.occurredAt, ref.at)))
    .get();
  const opening = paise(ref.balancePaise - Number(row?.total ?? 0));
  db.update(accounts)
    .set({ openingBalancePaise: opening, dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(and(eq(accounts.id, accountId), sql`${accounts.openingBalancePaise} <> ${opening}`))
    .run();
}
