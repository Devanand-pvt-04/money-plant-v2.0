import * as Crypto from 'expo-crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DEFAULT_CURRENCY, paise, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { accounts } from '@money-plant/db-schema';
import { getDb, type Database } from './db';
import { notifyLedgerChange } from './events';
import { OWN_TYPES } from './ledger';
import { rebaseOpening, writeTransaction } from './ledger-store';

export interface ManualEntry {
  direction: 'debit' | 'credit';
  /** Positive, in minor units of the account's currency. */
  amount: Paise;
  accountId: string;
  categoryId: string;
  counterparty?: string | null;
  note?: string | null;
  occurredAt?: string;
}

function liveAccount(db: Database, id: string, types: AccountType[]) {
  return db
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.id, id), isNull(accounts.deletedAt), inArray(accounts.type, types)))
    .get();
}

/**
 * CAP-7: a spend or money in that the user types. The user picked every
 * field, so it is confirmed and marked user-set, and its source is a
 * `manual` row holding the same fields. The category leg is in the account's
 * currency (decision 0017), so the entry balances in that currency.
 */
export async function addManualEntry(entry: ManualEntry): Promise<string> {
  if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) throw new Error('Enter an amount above zero');
  const db = await getDb();
  const account = liveAccount(db, entry.accountId, OWN_TYPES);
  if (!account) throw new Error('Pick one of your accounts');
  if (!liveAccount(db, entry.categoryId, ['category'])) throw new Error('Pick a category');
  const currency: CurrencyCode = account.currency ?? DEFAULT_CURRENCY;
  const id = Crypto.randomUUID();
  const occurredAt = entry.occurredAt ?? new Date().toISOString();
  const signed = paise(entry.direction === 'debit' ? -entry.amount : entry.amount);
  const counterparty = entry.counterparty?.trim() || null;
  writeTransaction(db, {
    id,
    occurredAt,
    counterparty,
    kind: entry.direction === 'debit' ? 'expense' : 'income',
    status: 'confirmed',
    confidence: 1,
    reviewReason: null,
    categoryReason: 'user',
    categoryRuleId: null,
    userSetFields: ['category', 'amount', 'account', 'occurredAt', ...(counterparty ? (['counterparty'] as const) : [])],
    note: entry.note?.trim() || null,
    postings: [
      { id: Crypto.randomUUID(), accountId: entry.accountId, amount: signed, currency },
      { id: Crypto.randomUUID(), accountId: entry.categoryId, amount: paise(-signed), currency },
    ],
    sources: [
      {
        id: Crypto.randomUUID(),
        kind: 'manual',
        sender: null,
        externalRef: null,
        fingerprint: `manual:${id}`,
        parsedFields: { direction: entry.direction, amount: entry.amount, currency, counterparty },
        receivedAt: new Date().toISOString(),
        confidence: 1,
        rawText: null,
      },
    ],
  });
  rebaseOpening(db, entry.accountId);
  notifyLedgerChange();
  return id;
}
