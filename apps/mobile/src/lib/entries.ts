import * as Crypto from 'expo-crypto';
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { DEFAULT_CURRENCY, currencyInfo, paise, type AccountType, type CurrencyCode, type Paise } from '@money-plant/core';
import { normaliseMerchant, ruleFromEntry, ruleMatches, widenedPattern, type Rule, type RuleMatch } from '@money-plant/categoriser';
import { accounts, transactions } from '@money-plant/db-schema';
import { splitTransfer, type LedgerTransaction, type UserSetField } from '@money-plant/matcher';
import { entryFeatures, ownedAccountIds as ledgerAccountIds, recategoriseHistory, toInput } from './categories';
import { getDb, type Database } from './db';
import { notifyLedgerChange } from './events';
import { derivedId } from './ids';
import { kvGet, kvSet } from './kv';
import { OWN_TYPES } from './ledger';
import { loadTransactions, rebaseOpening, systemAccountId, writeTransaction } from './ledger-store';
import { countCorrection, createRule, deleteRule, getRule, learnPatterns, listRules, updateRule } from './rules-store';
import { supabase } from './supabase';
import { cancelEntryNotification } from '../../modules/sms-reader';

/** LED-8: the user's latest distinct notes, offered as chips when writing one. */
export async function recentNotes(limit = 6): Promise<string[]> {
  const db = await getDb();
  const rows = db
    .select({ note: transactions.note })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), isNotNull(transactions.note)))
    .orderBy(desc(transactions.occurredAt))
    .limit(200)
    .all();
  const out: string[] = [];
  for (const { note } of rows) {
    const text = note?.trim();
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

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

// ---- Review (LED-6) and category corrections (CAT-3, CAT-8) ----

/** Review reasons that are about the category, so picking or accepting one settles them. */
const CATEGORY_REVIEWS = new Set(['person', 'pattern', 'category_unsure']);

export interface CategoryChange {
  /** CAT-3: the rule to offer, "always do this for this payee", or null when there is nothing to offer. */
  offer: RuleMatch | null;
  /** CAT-8: how many new patterns were proposed from this and earlier corrections. */
  proposed: number;
}

/**
 * The user picks a category for one or more entries (CAT-3, LED-8), as bulk
 * review does for one payee's entries. The choice is marked as user-set, so
 * automation never changes it again, and the rule or pattern that guessed
 * counts a correction. Patterns are learned once at the end, and the rule
 * offer is the first entry's.
 */
export async function setCategoryForEntries(ids: readonly string[], categoryId: string): Promise<CategoryChange> {
  const db = await getDb();
  if (!liveAccount(db, categoryId, ['category'])) throw new Error('Pick a category');
  const owned = ledgerAccountIds(db);
  let first: { tx: LedgerTransaction; features: NonNullable<ReturnType<typeof entryFeatures>> } | null = null;
  for (const id of ids) {
    const tx = await load(db, id);
    const features = entryFeatures(tx, owned);
    if (!features) {
      if (ids.length === 1) throw new Error("This entry can't take a category");
      continue;
    }
    first ??= { tx, features };
    const previous = tx.postings[features.categoryPostingIndex]!.accountId;
    const guessed = tx.categoryRuleId !== null && (tx.categoryReason === 'rule' || tx.categoryReason === 'pattern');
    // Picking the category the rule already chose keeps its guess, so it counts as right (decision 0037).
    const kept = guessed && previous === categoryId;
    if (guessed && !kept) await countCorrection(tx.categoryRuleId!);
    const settles = tx.status === 'pending' && tx.reviewReason !== null && CATEGORY_REVIEWS.has(tx.reviewReason);
    writeTransaction(db, {
      ...tx,
      categoryReason: kept ? tx.categoryReason : 'user',
      categoryRuleId: kept ? tx.categoryRuleId : null,
      userSetFields: withFields(tx.userSetFields, ['category']),
      postings: tx.postings.map((p, i) => (i === features.categoryPostingIndex ? { ...p, accountId: categoryId } : p)),
      ...(settles ? { status: 'confirmed' as const, reviewReason: null } : {}),
    });
    if (settles) cancelEntryNotification(id);
  }
  notifyLedgerChange();
  if (!first) return { offer: null, proposed: 0 };

  const proposed = await learnPatterns((entry) => {
    const f = entryFeatures(entry, owned);
    return f && { direction: f.direction, amount: f.amount, accountId: f.accountId, payeeKind: f.payeeKind };
  });
  const { tx, features } = first;
  const match = ruleFromEntry({ counterparty: tx.counterparty, vpa: features.vpa, direction: features.direction, payeeKind: features.payeeKind });
  const input = toInput({ ...features, counterparty: tx.counterparty, occurredAt: tx.occurredAt });
  const covered = (await listRules()).some(
    (rule) => rule.status === 'active' && rule.categoryId === categoryId && rule.match.kind === 'rule' && ruleMatches(rule.match, input, { cut: true }),
  );
  return { offer: covered ? null : match, proposed };
}

/**
 * Decision 0063 (LED-4): the user says an entry matched as a transfer between
 * their own accounts isn't one. It goes back to its own entries, each with
 * the payee its message named, filed again by rules and the dictionary, and
 * never paired again. Returns the entries' ids.
 */
export async function notATransfer(id: string): Promise<string[]> {
  const db = await getDb();
  const tx = await load(db, id);
  const owned = ledgerAccountIds(db);
  const uncategorised = { expense: await systemAccountId('uncategorised_expense'), income: await systemAccountId('uncategorised_income') };
  const split = splitTransfer(tx, (accountId) => owned.has(accountId), uncategorised, () => Crypto.randomUUID());
  if (!split) throw new Error("This entry can't be split back into payments");
  for (const entry of split) writeTransaction(db, entry);
  for (const posting of tx.postings) rebaseOpening(db, posting.accountId);
  const ids = new Set(split.map((entry) => entry.id));
  await recategoriseHistory({ only: (entry) => ids.has(entry.id) });
  cancelEntryNotification(id);
  notifyLedgerChange();
  return [...ids];
}

/** CAT-3: turns a correction into a rule and applies it to earlier entries automation may still change. */
export async function addRule(match: RuleMatch, categoryId: string): Promise<number> {
  await createRule({ match, categoryId });
  return recategoriseHistory();
}

/** CAT-8: the user accepts a proposed pattern; it then categorises matching entries that have no category yet. */
export async function acceptPattern(ruleId: string, autoConfirm: boolean): Promise<number> {
  await updateRule(ruleId, { status: 'active', autoConfirm });
  return recategoriseHistory({ uncategorisedOnly: true });
}

/**
 * Decision 0033: the user accepts a widening. The pattern they already have
 * takes the wider amounts and hours (keeping its note, its confirm setting and
 * its history), and the proposal goes. Its corrections so far no longer count
 * toward offering to pause it.
 */
export async function acceptWidening(proposalId: string): Promise<number> {
  const proposal = await getRule(proposalId);
  if (!proposal) throw new Error('This suggestion is gone');
  const target = widenedPattern(proposal, await listRules());
  if (!target) {
    // The pattern it widened was removed meanwhile: it becomes a pattern of its own.
    await updateRule(proposalId, { status: 'active' });
  } else {
    await updateRule(target.id, { match: proposal.match });
    await deleteRule(proposalId);
    await kvSet(KEPT_KEY(target.id), String(target.misses));
  }
  return recategoriseHistory({ uncategorisedOnly: true });
}

const KEPT_KEY = (ruleId: string) => `patterns.keptAt.${ruleId}`;

/** How many corrections a pattern had when the user last chose to keep it as it is (decision 0033). */
export async function keptAtMisses(ruleId: string): Promise<number | null> {
  const saved = await kvGet(KEPT_KEY(ruleId));
  return saved !== null && /^\d+$/.test(saved) ? Number(saved) : null;
}

/** Decision 0033: a pattern the user keeps correcting stops guessing until they turn it on again in Rules. */
export async function pausePattern(ruleId: string): Promise<void> {
  await updateRule(ruleId, { status: 'paused' });
}

/** Decision 0033: the user keeps a much-corrected pattern; asked again only after 3 more corrections. */
export async function keepPattern(rule: Pick<Rule, 'id' | 'misses'>): Promise<void> {
  await kvSet(KEPT_KEY(rule.id), String(rule.misses));
  notifyLedgerChange();
}

/**
 * Decision 0037: a much-corrected pattern that files by itself steps down to
 * suggesting in Review. Like keeping it, the pause question comes back only
 * after 3 more corrections.
 */
export async function askFirst(rule: Pick<Rule, 'id' | 'misses'>): Promise<void> {
  await kvSet(KEPT_KEY(rule.id), String(rule.misses));
  await updateRule(rule.id, { autoConfirm: false });
}

const ASKED_KEY = (ruleId: string) => `patterns.askedAt.${ruleId}`;

/** The kept count when the user last said "keep asking" to filing by itself (decision 0037). */
export async function askedAtRight(ruleId: string): Promise<number | null> {
  const saved = await kvGet(ASKED_KEY(ruleId));
  return saved !== null && /^\d+$/.test(saved) ? Number(saved) : null;
}

/**
 * Decision 0037: the user lets a pattern that keeps being right file by
 * itself. Entries waiting in Review with its guess are confirmed too.
 */
export async function trustPattern(ruleId: string): Promise<void> {
  await updateRule(ruleId, { autoConfirm: true });
  const db = await getDb();
  const waiting = db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.categoryRuleId, ruleId), eq(transactions.status, 'pending'), eq(transactions.reviewReason, 'pattern')))
    .all();
  if (waiting.length > 0) await confirmEntries(waiting.map((row) => row.id));
}

/** Decision 0037: the user wants a trusted pattern to keep asking; asked again after 8 more kept. */
export async function keepAsking(rule: Pick<Rule, 'id' | 'hits'>): Promise<void> {
  await kvSet(ASKED_KEY(rule.id), String(rule.hits));
  notifyLedgerChange();
}

export async function declinePattern(ruleId: string): Promise<void> {
  // Kept as declined, so the same idea is not proposed again.
  await updateRule(ruleId, { status: 'declined' });
}

/** The user confirms an entry as it is (LED-6). */
export async function confirmEntry(id: string): Promise<void> {
  await confirmEntries([id]);
}

/**
 * Confirms entries as they are (bulk review). A rule's or pattern's guess then
 * counts as right (decision 0037: counted from the entries). An AI guess the
 * AI was unsure about is shared as the shop's category, so the next person
 * gets it from the dictionary: only the shop name and category key go.
 */
export async function confirmEntries(ids: readonly string[]): Promise<void> {
  const db = await getDb();
  const owned = ledgerAccountIds(db);
  const confirmations = new Map<string, { merchant: string; key: string; name: string }>();
  for (const id of ids) {
    const tx = await load(db, id);
    writeTransaction(db, { ...tx, status: 'confirmed', reviewReason: null });
    // CAP-13: answered here, so its notification has nothing left to ask.
    cancelEntryNotification(id);
    if (tx.categoryReason === 'ai' && tx.reviewReason === 'category_unsure' && tx.counterparty) {
      const features = entryFeatures(tx, owned);
      const categoryId = features ? tx.postings[features.categoryPostingIndex]!.accountId : null;
      const category = categoryId ? db.select().from(accounts).where(eq(accounts.id, categoryId)).get() : undefined;
      if (category?.categoryKey && !category.categoryKey.endsWith('custom')) {
        const merchant = normaliseMerchant(tx.counterparty);
        confirmations.set(merchant, { merchant, key: category.categoryKey, name: tx.counterparty });
      }
    }
  }
  notifyLedgerChange();
  if (confirmations.size > 0) supabase.functions.invoke('categorise', { body: { confirm: [...confirmations.values()] } }).catch(() => {});
}
