import * as Crypto from 'expo-crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DEFAULT_CURRENCY, currencyInfo, paise, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { accounts } from '@money-plant/db-schema';
import type { LedgerTransaction } from '@money-plant/matcher';
import { getDb, type Database } from './db';
import { notifyLedgerChange } from './events';
import { derivedId } from './ids';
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

/**
 * The hidden account that balances transfers between currencies (LED-11,
 * decision 0017). One per user, with an id derived from the user's id, so
 * every phone makes the same one.
 */
async function exchangeAccountId(db: Database): Promise<string> {
  const id = await derivedId('system:exchange');
  const existing = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).get();
  if (!existing) {
    db.insert(accounts)
      .values({ id, type: 'exchange', name: 'Currency exchange', institution: null, last4: null, openingBalancePaise: 0, createdAt: new Date().toISOString(), dirty: 1 })
      .run();
  }
  return id;
}

export interface ManualTransfer {
  fromId: string;
  toId: string;
  /** Positive, in the from account's currency. */
  amount: Paise;
  /** Positive, in the to account's currency: what arrived. Needed only when the two currencies differ (LED-11). */
  received?: Paise;
  note?: string | null;
  occurredAt?: string;
}

/**
 * CAP-7: money moved between the user's own accounts (a cash withdrawal to
 * the Cash wallet, a card bill, a move to another bank). It is not spending,
 * so there is no category leg: one account goes down and the other up.
 * Between currencies, both real amounts are kept and the exchange account
 * balances each currency (LED-11).
 */
export async function addManualTransfer(entry: ManualTransfer): Promise<string> {
  if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) throw new Error('Enter an amount above zero');
  if (entry.fromId === entry.toId) throw new Error('Pick two different accounts');
  const db = await getDb();
  const from = liveAccount(db, entry.fromId, OWN_TYPES);
  const to = liveAccount(db, entry.toId, OWN_TYPES);
  if (!from || !to) throw new Error('Pick two of your accounts');
  const fromCurrency: CurrencyCode = from.currency ?? DEFAULT_CURRENCY;
  const toCurrency: CurrencyCode = to.currency ?? DEFAULT_CURRENCY;
  const crossCurrency = fromCurrency !== toCurrency;
  const id = Crypto.randomUUID();
  let legs: LedgerTransaction['postings'];
  if (crossCurrency) {
    const received = entry.received;
    if (received === undefined || !Number.isSafeInteger(received) || received <= 0) {
      throw new Error(`Enter how much ${currencyInfo(toCurrency).name} arrived`);
    }
    const exchange = await exchangeAccountId(db);
    legs = [
      { id: Crypto.randomUUID(), accountId: entry.fromId, amount: paise(-entry.amount), currency: fromCurrency },
      { id: Crypto.randomUUID(), accountId: exchange, amount: entry.amount, currency: fromCurrency },
      { id: Crypto.randomUUID(), accountId: exchange, amount: paise(-received), currency: toCurrency },
      { id: Crypto.randomUUID(), accountId: entry.toId, amount: received, currency: toCurrency },
    ];
  } else {
    legs = [
      { id: Crypto.randomUUID(), accountId: entry.fromId, amount: paise(-entry.amount), currency: fromCurrency },
      { id: Crypto.randomUUID(), accountId: entry.toId, amount: entry.amount, currency: toCurrency },
    ];
  }
  writeTransaction(db, {
    id,
    occurredAt: entry.occurredAt ?? new Date().toISOString(),
    counterparty: null,
    kind: 'transfer',
    status: 'confirmed',
    confidence: 1,
    reviewReason: null,
    categoryReason: null,
    categoryRuleId: null,
    userSetFields: ['kind', 'amount', 'account', 'occurredAt'],
    note: entry.note?.trim() || null,
    postings: legs,
    sources: [
      {
        id: Crypto.randomUUID(),
        kind: 'manual',
        sender: null,
        externalRef: null,
        fingerprint: `manual:${id}`,
        parsedFields: {
          direction: 'transfer',
          amount: entry.amount,
          currency: fromCurrency,
          ...(crossCurrency ? { received: entry.received, receivedCurrency: toCurrency } : {}),
        },
        receivedAt: new Date().toISOString(),
        confidence: 1,
        rawText: null,
      },
    ],
  });
  rebaseOpening(db, entry.fromId);
  rebaseOpening(db, entry.toId);
  notifyLedgerChange();
  return id;
}
