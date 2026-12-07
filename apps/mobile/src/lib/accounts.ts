import * as Crypto from 'expo-crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DEFAULT_CURRENCY, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { accounts, balanceRefs, type LocalAccount } from '@money-plant/db-schema';
import { getDb } from './db';
import { notifyLedgerChange } from './events';

export interface AccountInput {
  type: AccountType;
  /** For `custom` accounts (ACC-6). */
  accountTypeId?: string | null;
  name: string;
  institution: string | null;
  last4: string | null;
  /** Signed: money owed on a card, loan or liability type is negative. In minor units of `currency`. */
  openingBalance: Paise;
  /** INR when left out (ACC-12). */
  currency?: CurrencyCode;
}

/**
 * Types that can hold another currency (decision 0017). Deposits, funds,
 * stocks, NPS and savings schemes are Indian products priced in rupees.
 */
export const FOREIGN_CAPABLE_TYPES: ReadonlySet<AccountType> = new Set(['bank', 'cash', 'wallet', 'credit_card', 'loan', 'custom']);

/** Returns the new account's id. */
export async function createAccount(input: AccountInput): Promise<string> {
  const db = await getDb();
  const id = Crypto.randomUUID();
  const createdAt = new Date().toISOString();
  // The balance the user typed is the balance now; SMS imported later for earlier dates must not change it.
  await db.insert(balanceRefs).values({ accountId: id, kind: 'user', balancePaise: input.openingBalance, at: createdAt });
  await db.insert(accounts).values({
    id,
    type: input.type,
    name: input.name,
    institution: input.institution,
    last4: input.last4,
    accountTypeId: input.accountTypeId ?? null,
    openingBalancePaise: input.openingBalance,
    currency: FOREIGN_CAPABLE_TYPES.has(input.type) ? (input.currency ?? DEFAULT_CURRENCY) : DEFAULT_CURRENCY,
    createdAt,
    dirty: 1,
  });
  notifyLedgerChange();
  return id;
}

/** One account that hasn't been deleted, or null. */
export async function getAccount(id: string): Promise<LocalAccount | null> {
  const db = await getDb();
  return db.select().from(accounts).where(and(eq(accounts.id, id), isNull(accounts.deletedAt))).get() ?? null;
}

/** NW-4: the details the user can change on an account's page. The type and currency stay. */
export async function updateAccount(id: string, changes: { name?: string; institution?: string | null; last4?: string | null }): Promise<void> {
  const name = changes.name?.trim();
  if (name !== undefined && name === '') throw new Error('Give the account a name');
  const last4 = changes.last4 === undefined ? undefined : changes.last4?.trim() || null;
  if (last4 && !/^\d{4}$/.test(last4)) throw new Error('Last 4 digits must be exactly 4 numbers');
  const db = await getDb();
  await db
    .update(accounts)
    .set({
      ...(name !== undefined ? { name } : {}),
      ...(changes.institution !== undefined ? { institution: changes.institution?.trim() || null } : {}),
      ...(last4 !== undefined ? { last4 } : {}),
      dirty: 1,
      rev: sql`${accounts.rev} + 1`,
    })
    .where(eq(accounts.id, id));
  notifyLedgerChange();
}

/** Soft delete, so the deletion syncs to other devices. */
export async function deleteAccount(id: string): Promise<void> {
  const db = await getDb();
  await db
    .update(accounts)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(eq(accounts.id, id));
  notifyLedgerChange();
}
