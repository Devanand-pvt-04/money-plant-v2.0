import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { paise, type AccountType, type Paise } from '@money-plant/core';
import { accounts, postings, transactions, type LocalAccount } from '@money-plant/db-schema';
import { getDb } from './db';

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
