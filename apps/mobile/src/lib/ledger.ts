import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import { normaliseMerchant, type CategoryLook } from '@money-plant/categoriser';
import {
  ACCOUNT_TYPE_LABELS,
  DEFAULT_CURRENCY,
  LIABILITY_TYPES,
  paise,
  reconcile,
  statementEnd,
  type AccountType,
  type BalanceAnchorPoint,
  type CurrencyCode,
  type Paise,
  type Reconciliation,
} from '@money-plant/core';
import { accountTypes, accounts, balanceAnchors, balanceRefs, captureLog, merchantCache, postings, sources, transactions, type LocalAccount } from '@money-plant/db-schema';
import type { LedgerTransaction } from '@money-plant/matcher';
import { getDb } from './db';
import { marketValues } from './demat';
import { depositValue, listDeposits, schemeValues } from './deposits';
import { notifyLedgerChange } from './events';
import { fundValues } from './funds';
import { homeConverter } from './home-money';
import { loadTransactions, rebaseOpening, setBalanceRef, SqliteLedgerStore } from './ledger-store';
import { cancelEntryNotification } from '../../modules/sms-reader';

/** Accounts the user owns, as opposed to categories and people, which are accounts too. */
export const OWN_TYPES: AccountType[] = ['bank', 'cash', 'wallet', 'credit_card', 'loan', 'fd', 'rd', 'mutual_fund', 'stock', 'nps', 'savings_scheme', 'custom'];

export interface AccountBalance {
  account: LocalAccount;
  /** Opening balance plus every posting, never a stored total, in the account's currency. */
  balance: Paise;
  /** Whether the ledger matches the latest balance the bank or card reported (LED-7); null when none has. */
  reconciliation: Reconciliation | null;
  /**
   * What it is worth today, in the account's currency (NW-1): the balance,
   * plus interest so far on a deposit or savings scheme, or funds, shares and
   * NPS at their latest prices.
   */
  value: Paise;
  /** The value in the home currency at today's rate (NW-7), or null while no rate is known. */
  homeValue: Paise | null;
  /** "Credit card", or the custom type's name (ACC-6). */
  typeLabel: string;
  /** Money owed rather than held: cards, loans and liability types. */
  liability: boolean;
  /** Whether it counts toward net worth; a custom type can leave it out (ACC-6). */
  inNetWorth: boolean;
}

/**
 * The user's own accounts with their balances (NW-1). Balances come from one
 * summing query; only accounts with a balance from the bank or card read
 * their dated postings, to check the ledger against it (LED-7).
 */
export async function listAccountBalances(): Promise<AccountBalance[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(accounts)
    .where(and(isNull(accounts.deletedAt), inArray(accounts.type, OWN_TYPES)))
    .orderBy(asc(accounts.name))
    .all();
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const sums = db
    .select({ accountId: postings.accountId, total: sql<number>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, ids), isNull(transactions.deletedAt)))
    .groupBy(postings.accountId)
    .all();
  const totals = new Map(sums.map((s) => [s.accountId, Number(s.total)]));

  // LED-7: balances the bank reported by SMS or statement.
  const anchorsOf = new Map<string, BalanceAnchorPoint[]>();
  const anchorRows = db
    .select({ accountId: balanceAnchors.accountId, observedAt: balanceAnchors.observedAt, balancePaise: balanceAnchors.balancePaise, sourceKind: sources.kind })
    .from(balanceAnchors)
    .leftJoin(sources, eq(sources.id, balanceAnchors.sourceId))
    .where(and(inArray(balanceAnchors.accountId, ids), isNull(balanceAnchors.deletedAt)))
    // Two readings of one moment (a statement imported again): the newer is the latest.
    .orderBy(asc(balanceAnchors.observedAt), asc(balanceAnchors.createdAt))
    .all();
  for (const a of anchorRows) {
    const list = anchorsOf.get(a.accountId) ?? [];
    list.push({ observedAt: a.observedAt, balance: paise(a.balancePaise), from: a.sourceKind === 'statement' ? 'statement' : 'sms' });
    anchorsOf.set(a.accountId, list);
  }
  // Decision 0024: a card without a credit limit is checked against its latest bill, at the end of the statement day.
  for (const account of rows) {
    if (account.type !== 'credit_card' || account.creditLimitPaise !== null || !account.billStatementOn || account.billTotalPaise === null) continue;
    const list = anchorsOf.get(account.id) ?? [];
    list.push({ observedAt: statementEnd(account.billStatementOn), balance: paise(-account.billTotalPaise), from: 'statement' });
    anchorsOf.set(account.id, list);
  }
  const checked = [...anchorsOf.keys()];
  const dated =
    checked.length === 0
      ? []
      : db
          .select({ accountId: postings.accountId, occurredAt: transactions.occurredAt, amount: postings.amountPaise })
          .from(postings)
          .innerJoin(transactions, eq(transactions.id, postings.transactionId))
          .where(and(inArray(postings.accountId, checked), isNull(transactions.deletedAt)))
          .all();

  const customTypes = new Map(db.select().from(accountTypes).all().map((t) => [t.id, t]));
  // NW-1: deposits with interest so far, funds, shares and NPS at their latest prices.
  const balances = new Map(rows.map((account) => [account.id, paise(account.openingBalancePaise + (totals.get(account.id) ?? 0))]));
  const [depositTerms, funds, markets, schemes] = await Promise.all([listDeposits(), fundValues(balances), marketValues(balances), schemeValues()]);
  const openDeposits = new Map(depositTerms.filter((d) => !d.closedAt).map((d) => [d.accountId, d]));
  // NW-7: each value in the home currency at today's rate; missing rates are asked for in the background.
  const now = new Date().toISOString();
  const converter = await homeConverter(rows.map((row) => ({ currency: row.currency, occurredAt: now })));
  return rows.map((account) => {
    const balance = balances.get(account.id)!;
    const deposit = openDeposits.get(account.id);
    const valued = funds.get(account.id) ?? markets.get(account.id) ?? schemes.get(account.id);
    const value = valued ? valued.value : deposit ? paise(balance + depositValue(deposit).interest) : balance;
    const anchors = anchorsOf.get(account.id);
    const reconciliation = anchors
      ? reconcile(
          paise(account.openingBalancePaise),
          dated.filter((p) => p.accountId === account.id).map((p) => ({ occurredAt: p.occurredAt, amount: paise(p.amount) })),
          anchors,
        )
      : null;
    const custom = account.accountTypeId ? customTypes.get(account.accountTypeId) : undefined;
    const home = converter.toHome(value, account.currency, now);
    return {
      account,
      balance,
      value,
      reconciliation,
      homeValue: home === null ? null : paise(home),
      typeLabel: custom?.name ?? ACCOUNT_TYPE_LABELS[account.type],
      liability: custom ? custom.class === 'liability' : LIABILITY_TYPES.has(account.type),
      inNetWorth: custom ? custom.inNetWorth === 1 : true,
    };
  });
}

/** The value counted in totals: in the home currency, or 0 while no rate is known. */
export const homeValueOf = (b: AccountBalance): number => b.homeValue ?? 0;

/**
 * NW-1: balances are signed, so cards and loans already count as negative;
 * deposits and investments count at their value today.
 * NW-7: in the home currency; an account with no known rate yet counts as 0
 * (see `missingRates`).
 */
export function netWorth(balances: readonly AccountBalance[]): Paise {
  return paise(balances.filter((b) => b.inNetWorth).reduce((sum, b) => sum + homeValueOf(b), 0));
}

/** Accounts left out of totals because their currency has no rate yet. */
export function missingRates(balances: readonly AccountBalance[]): AccountBalance[] {
  return balances.filter((b) => b.inNetWorth && b.homeValue === null && b.value !== 0);
}

export interface TransactionRow {
  tx: LedgerTransaction;
  /** The category the entry counts toward, as "Food › Lunch" (CAT-5), with what its icon needs. */
  category: { id: string; name: string; look: CategoryLook } | null;
  /** For AI-categorised entries: how sure the AI was (CAT-6). */
  aiConfidence: number | null;
  /** The postings on the user's own accounts, for display. */
  legs: { accountId: string; accountName: string; amount: Paise; currency: CurrencyCode }[];
  /** A debt settled another way (decision 0027) or from before the app (decision 0032): no money moved in any account. */
  settled: boolean;
  /** A share or loan from before the app (decision 0032): only what the person owes, no money moved now. */
  fromBefore: boolean;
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
  const merchants = txs.some((tx) => tx.categoryReason === 'ai')
    ? new Map(db.select().from(merchantCache).all().map((m) => [m.merchant, m.confidence]))
    : new Map<string, number>();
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
      aiConfidence: tx.categoryReason === 'ai' && tx.counterparty ? (merchants.get(normaliseMerchant(tx.counterparty)) ?? null) : null,
      settled: tx.postings.some((p) => byId.get(p.accountId)?.type === 'settled'),
      fromBefore: tx.sources.some((s) => typeof s.parsedFields.before === 'string'),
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

/** The newest `limit` entries, for Home (HOME-1). */
export async function listLatestTransactions(limit: number): Promise<TransactionRow[]> {
  const db = await getDb();
  const rows = db.select().from(transactions).where(isNull(transactions.deletedAt)).orderBy(desc(transactions.occurredAt)).limit(limit).all();
  return withLegs(loadTransactions(db, rows));
}

/**
 * One account's entries newest first between `from` (inclusive) and `to`
 * (exclusive), as ISO times, for its page (LED-7).
 */
export async function listAccountTransactions(accountId: string, range: { from: string; to: string }): Promise<TransactionRow[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(transactions)
    .where(
      and(
        isNull(transactions.deletedAt),
        gte(transactions.occurredAt, range.from),
        lt(transactions.occurredAt, range.to),
        inArray(transactions.id, db.select({ id: postings.transactionId }).from(postings).where(eq(postings.accountId, accountId))),
      ),
    )
    .orderBy(desc(transactions.occurredAt))
    .all();
  return withLegs(loadTransactions(db, rows));
}

/**
 * The account's balance just before `at`: its opening balance plus every
 * posting before then, so a page can show the balance after each day.
 * Also the time of its oldest entry, so the page knows how far back to offer.
 */
export async function accountHistory(accountId: string, at: string): Promise<{ balanceBefore: Paise; firstEntryAt: string | null }> {
  const db = await getDb();
  const account = db.select({ opening: accounts.openingBalancePaise }).from(accounts).where(eq(accounts.id, accountId)).get();
  const live = and(eq(postings.accountId, accountId), isNull(transactions.deletedAt));
  const before = db
    .select({ total: sql<number>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(live, lt(transactions.occurredAt, at)))
    .get();
  const first = db
    .select({ at: sql<string | null>`min(${transactions.occurredAt})` })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(live)
    .get();
  return { balanceBefore: paise((account?.opening ?? 0) + Number(before?.total ?? 0)), firstEntryAt: first?.at ?? null };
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
  cancelEntryNotification(id);
  notifyLedgerChange();
}

/** NW-1: the user says what the balance is now. Earlier entries keep their effect on history only. */
export async function setCurrentBalance(accountId: string, balance: Paise): Promise<void> {
  const db = await getDb();
  setBalanceRef(db, accountId, { kind: 'user', balance, at: new Date().toISOString() });
  rebaseOpening(db, accountId);
  notifyLedgerChange();
}

/**
 * LED-7: one-tap fix for a gap. Trusts the balance the bank reported, the one
 * the gap was shown for, as the balance at that moment.
 */
export async function adoptBankBalance(accountId: string, anchor: { balance: Paise; observedAt: string }): Promise<void> {
  const db = await getDb();
  setBalanceRef(db, accountId, { kind: 'user', balance: anchor.balance, at: anchor.observedAt });
  rebaseOpening(db, accountId);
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
