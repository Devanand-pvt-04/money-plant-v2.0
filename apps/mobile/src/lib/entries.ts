import * as Crypto from 'expo-crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DEFAULT_CURRENCY, currencyInfo, paise, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { accounts, transactions } from '@money-plant/db-schema';
import type { LedgerTransaction, UserSetField } from '@money-plant/matcher';
import { getDb, type Database } from './db';
import { notifyLedgerChange } from './events';
import { derivedId } from './ids';
import { OWN_TYPES } from './ledger';
import { loadTransactions, rebaseOpening, writeTransaction } from './ledger-store';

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

async function load(db: Database, id: string): Promise<LedgerTransaction> {
  const [tx] = loadTransactions(db, db.select().from(transactions).where(and(eq(transactions.id, id), isNull(transactions.deletedAt))).all());
  if (!tx) throw new Error('This entry was removed');
  return tx;
}

function ownedAccountIds(db: Database): Set<string> {
  return new Set(
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isNull(accounts.deletedAt), inArray(accounts.type, OWN_TYPES)))
      .all()
      .map((a) => a.id),
  );
}

const withFields = (fields: readonly UserSetField[], add: readonly UserSetField[]) => [...new Set([...fields, ...add])];

export interface EntryEdit {
  counterparty?: string | null;
  note?: string | null;
  /** Positive; the direction stays as it was. */
  amount?: Paise;
  occurredAt?: string;
  accountId?: string;
  categoryId?: string;
}

/**
 * LED-8: the user edits an entry. Each changed field is marked user-set, so
 * capture, matching and AI leave it alone afterwards. The parsed values stay
 * in the entry's sources. An entry with more than two postings (a transfer
 * between currencies) can have its words and date changed, not its money.
 */
export async function editEntry(id: string, edit: EntryEdit): Promise<void> {
  const db = await getDb();
  const tx = await load(db, id);
  const owned = ownedAccountIds(db);
  const fields: UserSetField[] = [];
  const next: LedgerTransaction = { ...tx, postings: tx.postings.map((p) => ({ ...p })) };
  const touched = new Set<string>(tx.postings.filter((p) => owned.has(p.accountId)).map((p) => p.accountId));

  if (edit.counterparty !== undefined && (edit.counterparty?.trim() || null) !== tx.counterparty) {
    next.counterparty = edit.counterparty?.trim() || null;
    fields.push('counterparty');
  }
  if (edit.note !== undefined && (edit.note?.trim() || null) !== tx.note) {
    next.note = edit.note?.trim() || null;
    fields.push('note');
  }
  if (edit.occurredAt !== undefined && edit.occurredAt !== tx.occurredAt) {
    next.occurredAt = edit.occurredAt;
    fields.push('occurredAt');
  }
  if (edit.amount !== undefined || edit.accountId !== undefined || edit.categoryId !== undefined) {
    if (next.postings.length !== 2) throw new Error("This entry's amounts and accounts can't be changed here yet");
    if (edit.amount !== undefined) {
      if (!Number.isSafeInteger(edit.amount) || edit.amount <= 0) throw new Error('Enter an amount above zero');
      if (edit.amount !== Math.abs(next.postings[0]!.amount)) {
        for (const p of next.postings) p.amount = paise(Math.sign(p.amount) * edit.amount);
        fields.push('amount');
      }
    }
    if (edit.accountId !== undefined) {
      if (!owned.has(edit.accountId)) throw new Error('Pick one of your accounts');
      const own = next.postings.find((p) => owned.has(p.accountId) && (tx.kind !== 'transfer' || p.amount < 0));
      // An account holds only its own currency (ACC-12), so a dollar entry can't move to a rupee account.
      const postingCurrency = own?.currency ?? DEFAULT_CURRENCY;
      const target = liveAccount(db, edit.accountId, OWN_TYPES)?.currency ?? DEFAULT_CURRENCY;
      if (own && own.accountId !== edit.accountId) {
        if (target !== postingCurrency) {
          throw new Error(`This entry is in ${postingCurrency}. Pick an account in ${postingCurrency}, or remove it and add it again in ${target}.`);
        }
        own.accountId = edit.accountId;
        touched.add(edit.accountId);
        fields.push('account');
      }
    }
    if (edit.categoryId !== undefined) {
      if (tx.kind === 'transfer') throw new Error("A transfer doesn't have a category");
      if (!liveAccount(db, edit.categoryId, ['category'])) throw new Error('Pick a category');
      const leg = next.postings.find((p) => !owned.has(p.accountId));
      if (leg && leg.accountId !== edit.categoryId) {
        leg.accountId = edit.categoryId;
        next.categoryReason = 'user';
        next.categoryRuleId = null;
        fields.push('category');
      }
    }
  }
  if (fields.length === 0) return;
  next.userSetFields = withFields(tx.userSetFields, fields);
  writeTransaction(db, next);
  for (const accountId of touched) rebaseOpening(db, accountId);
  notifyLedgerChange();
}
