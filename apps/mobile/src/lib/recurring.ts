import * as Crypto from 'expo-crypto';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import {
  LIABILITY_TYPES,
  addDays,
  autopayTarget,
  dateKey,
  daysBetween,
  nextOccurrence,
  paise,
  startOfDate,
  type CurrencyCode,
  type DateKey,
  type Paise,
} from '@money-plant/core';
import { accountTypes, accounts, recurring, transactions, type LocalRecurring } from '@money-plant/db-schema';
import {
  amountClose,
  applyPreDebit,
  debitOf,
  detectRecurring,
  digitsMatch,
  dueState,
  institutionBank,
  linkPayment,
  payeeMatches,
  paymentCandidates,
  settleRecurring,
  unlinkPayment,
  shortfall,
  type Debit,
  type RecurringPayment,
} from '@money-plant/matcher';
import { normaliseMerchant } from '@money-plant/categoriser';
import { GENERIC_PAYEE, type ParsedPreDebit } from '@money-plant/parser';
import { formatAmount } from '@/components/format';
import { homeCurrency } from './home-currency';
import { getDb } from './db';
import { listDeposits } from './deposits';
import { notifyLedgerChange } from './events';
import { listHoldings, payingAccounts, toTransfer } from './funds';
import { OWN_TYPES, listAccountBalances, type AccountBalance } from './ledger';
import { loadTransactions, writeTransaction } from './ledger-store';
import { entryFeatures, ownedAccountIds, recategoriseHistory } from './categories';
import { cancelScheduled, notifyAt, requestNotificationPermission } from './notifications';

/** How far back detection and matching look: the 6-month import plus a margin. */
const HISTORY_DAYS = 200;
const REMINDER_PREFIX = 'rec:';
/** Reminders go out at 9 am, 3 days and 1 day before the due date (REC-3). */
const REMINDER_DAYS = [3, 1] as const;
const REMINDER_HOUR = 9;
/** Accounts a recurring payment can pay into: a transfer to one counts as its payment (SIPs, RD instalments, EMIs). */
const HOLDING_TYPES = ['mutual_fund', 'fd', 'rd', 'stock', 'nps', 'savings_scheme', 'loan'] as const;

export const today = (): DateKey => dateKey(new Date());

/** A payment's amount in its own currency. */
export const recurringAmount = (item: Pick<RecurringPayment, 'amount' | 'currency'>): string => formatAmount(item.amount, item.currency ?? homeCurrency());

function toPayment(row: LocalRecurring): RecurringPayment {
  return {
    id: row.id,
    name: row.name,
    vpa: row.vpa,
    merchant: row.merchant,
    amount: paise(row.amountPaise),
    currency: row.currency,
    cadence: row.cadence,
    anchorDay: row.anchorDay,
    nextDue: row.nextDue,
    accountId: row.accountId,
    categoryId: row.categoryAccountId,
    status: row.status,
    origin: row.origin,
    mandateRef: row.mandateRef,
    lastPaidAt: row.lastPaidAt,
    lastTransactionId: row.lastTransactionId,
    notPaidBy: parseIds(row.notPaidBy),
  };
}

function parseIds(text: string): string[] {
  try {
    const ids: unknown = JSON.parse(text);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function toRow(item: Omit<RecurringPayment, 'id' | 'currency'>) {
  return {
    name: item.name,
    vpa: item.vpa,
    merchant: item.merchant,
    amountPaise: item.amount,
    cadence: item.cadence,
    anchorDay: item.anchorDay,
    nextDue: item.nextDue,
    accountId: item.accountId,
    categoryAccountId: item.categoryId,
    status: item.status,
    origin: item.origin,
    mandateRef: item.mandateRef,
    lastPaidAt: item.lastPaidAt,
    lastTransactionId: item.lastTransactionId,
    notPaidBy: JSON.stringify(item.notPaidBy ?? []),
  };
}

export async function listRecurring(): Promise<RecurringPayment[]> {
  const db = await getDb();
  return db.select().from(recurring).where(isNull(recurring.deletedAt)).all().map(toPayment);
}

export async function getRecurring(id: string): Promise<RecurringPayment | null> {
  const db = await getDb();
  const row = db.select().from(recurring).where(eq(recurring.id, id)).get();
  return row && row.deletedAt === null ? toPayment(row) : null;
}

/** Writes a recurring payment and marks it for sync. A new one gets an id. */
async function write(item: RecurringPayment | Omit<RecurringPayment, 'id'>): Promise<string> {
  const db = await getDb();
  const id = 'id' in item ? item.id : Crypto.randomUUID();
  // The amount is in the paying account's currency, else the home currency (decision 0017).
  const currency =
    item.currency ??
    (item.accountId ? db.select({ currency: accounts.currency }).from(accounts).where(eq(accounts.id, item.accountId)).get()?.currency : undefined) ??
    homeCurrency();
  const values = { ...toRow(item), currency };
  db.insert(recurring)
    .values({ id, ...values, createdAt: new Date().toISOString(), dirty: 1 })
    .onConflictDoUpdate({ target: recurring.id, set: { ...values, dirty: 1, rev: sql`${recurring.rev} + 1` } })
    .run();
  return id;
}

export interface RecurringInput {
  name: string;
  amount: Paise;
  cadence: RecurringPayment['cadence'];
  nextDue: DateKey;
  accountId: string | null;
  categoryId: string | null;
  /** A UPI ID or a merchant name, as the user typed it; debits to it count as this payment. */
  payee: string | null;
  /** The amount's currency; left out, the paying account's, else the home currency (decision 0017). */
  currency?: CurrencyCode;
}

function payeeFields(payee: string | null): Pick<RecurringPayment, 'vpa' | 'merchant'> {
  const text = payee?.trim() ?? '';
  if (!text) return { vpa: null, merchant: null };
  return text.includes('@') ? { vpa: text.toLowerCase(), merchant: null } : { vpa: null, merchant: normaliseMerchant(text) };
}

/** REC-2: the user adds or edits a recurring payment. */
export async function saveRecurring(id: string | null, input: RecurringInput): Promise<string> {
  if (!input.name.trim()) throw new Error('Give it a name');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('Enter an amount above zero');
  const existing = id ? await getRecurring(id) : null;
  const payee = payeeFields(input.payee ?? input.name);
  const anchorDay = input.cadence === 'weekly' ? null : Number(input.nextDue.slice(8));
  const savedId = await write({
    ...(existing ?? { status: 'active' as const, origin: 'manual' as const, mandateRef: null, lastPaidAt: null, lastTransactionId: null }),
    ...(existing ? { id: existing.id } : {}),
    name: input.name.trim(),
    amount: input.amount,
    cadence: input.cadence,
    anchorDay,
    nextDue: input.nextDue,
    accountId: input.accountId,
    categoryId: input.categoryId,
    // Not the old one: a payment moved to an account in another currency takes that account's.
    currency: input.currency,
    ...payee,
  });
  await requestNotificationPermission().catch(() => false);
  await refreshRecurring();
  notifyLedgerChange();
  return savedId;
}

export async function setRecurringStatus(id: string, status: RecurringPayment['status']): Promise<void> {
  const item = await getRecurring(id);
  if (!item) return;
  let nextDue = item.nextDue;
  // A payment resumed after a pause, or accepted late, starts from its next date still ahead.
  if (status === 'active') {
    while (dueState({ nextDue }, today()).overdue) nextDue = nextOccurrence(nextDue, item.cadence, item.anchorDay);
  }
  await write({ ...item, status, nextDue });
  if (status === 'active') await requestNotificationPermission().catch(() => false);
  await refreshRecurring();
  notifyLedgerChange();
}

export async function deleteRecurring(id: string): Promise<void> {
  const db = await getDb();
  db.update(recurring)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${recurring.rev} + 1` })
    .where(eq(recurring.id, id))
    .run();
  await refreshRecurring();
  notifyLedgerChange();
}

/**
 * The user says this occurrence is done: paid some way the app didn't see
 * (`paid`), or not happening this time (skipped). Either way the due date moves on.
 */
export async function closeOccurrence(id: string, how: 'paid' | 'skipped'): Promise<void> {
  const item = await getRecurring(id);
  if (!item) return;
  await write({
    ...item,
    nextDue: nextOccurrence(item.nextDue, item.cadence, item.anchorDay),
    ...(how === 'paid' ? { lastPaidAt: new Date().toISOString(), lastTransactionId: null } : {}),
  });
  await refreshRecurring();
  notifyLedgerChange();
}

/** Accounts money is saved or invested in: a recurring payment into one "goes into" it (decision 0042). */
export const PAYS_INTO_TYPES = ['mutual_fund', 'fd', 'rd', 'stock', 'nps', 'savings_scheme'] as const;

async function paysIntoAccounts(): Promise<Set<string>> {
  const db = await getDb();
  return new Set(
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isNull(accounts.deletedAt), inArray(accounts.type, [...PAYS_INTO_TYPES])))
      .all()
      .map((a) => a.id),
  );
}

/**
 * Decision 0042: links tracked autopays with nothing chosen to the RD, PPF or
 * fund their payee and amount fit, so the screen says what they pay into.
 * Returns how many changed.
 */
async function linkAutopays(items: readonly RecurringPayment[]): Promise<number> {
  const open = items.filter((item) => item.categoryId === null && item.status !== 'declined' && !GENERIC_PAYEE.test(item.name.trim()));
  if (open.length === 0) return 0;
  const deposits = (await listDeposits())
    .filter((d) => d.closedAt === null)
    .map((d) => ({ accountId: d.accountId, kind: d.kind, amount: paise(d.amountPaise), payee: d.payee, paidFromAccountId: d.paidFromAccountId }));
  const funds = (await listHoldings()).map((h) => ({ accountId: h.accountId, sipPaise: h.sipPaise === null ? null : paise(h.sipPaise), amc: h.amc }));
  let changed = 0;
  for (const item of open) {
    const target = autopayTarget({ payee: item.name, amount: item.amount, accountId: item.accountId }, deposits, funds);
    if (!target) continue;
    await write({ ...item, categoryId: target });
    changed++;
  }
  return changed;
}

/**
 * Decision 0042: a debit that paid an autopay going into an investment becomes
 * money moved into it, not spending, unless the user set the entry's kind.
 * Deposits and funds often do this themselves; this covers links the user
 * chose. Investments are in rupees, so only rupee debits move (decision 0017).
 */
async function moveIntoInvestment(transactionIds: readonly string[], into: string): Promise<number> {
  if (transactionIds.length === 0) return 0;
  const db = await getDb();
  const paying = payingAccounts(db);
  let changed = 0;
  for (const tx of loadTransactions(db, db.select().from(transactions).where(inArray(transactions.id, [...transactionIds])).all())) {
    if (tx.kind !== 'expense' || tx.userSetFields.includes('kind') || tx.postings.length !== 2) continue;
    const leg = tx.postings.find((p) => paying.has(p.accountId) && p.amount < 0);
    if (!leg || leg.accountId === into) continue;
    toTransfer(db, tx, leg, [{ accountId: into, amount: paise(-leg.amount) }]);
    changed++;
  }
  return changed;
}

/** Review questions about the category, which a recurring payment's category answers. */
const CATEGORY_REVIEWS = new Set(['person', 'pattern', 'category_unsure']);

/**
 * Decision 0057: entries that paid a recurring payment take its spending
 * category, unless the user picked one or it is a refund. Returns how many changed.
 */
async function fileUnder(item: RecurringPayment, transactionIds: readonly string[]): Promise<number> {
  if (!item.categoryId || transactionIds.length === 0) return 0;
  const db = await getDb();
  const category = db.select({ type: accounts.type, deletedAt: accounts.deletedAt }).from(accounts).where(eq(accounts.id, item.categoryId)).get();
  if (!category || category.type !== 'category' || category.deletedAt !== null) return 0;
  const owned = ownedAccountIds(db);
  let changed = 0;
  for (const tx of loadTransactions(db, db.select().from(transactions).where(inArray(transactions.id, [...transactionIds])).all())) {
    if (tx.kind !== 'expense' || tx.userSetFields.includes('category') || tx.categoryReason === 'user' || tx.categoryReason === 'refund') continue;
    const features = entryFeatures(tx, owned);
    if (!features || features.direction !== 'debit') continue;
    const leg = tx.postings[features.categoryPostingIndex]!;
    if (leg.accountId === item.categoryId && tx.categoryReason === 'recurring') continue;
    const settles = tx.status === 'pending' && tx.reviewReason !== null && CATEGORY_REVIEWS.has(tx.reviewReason);
    writeTransaction(db, {
      ...tx,
      categoryReason: 'recurring',
      categoryRuleId: item.id,
      postings: tx.postings.map((p, i) => (i === features.categoryPostingIndex ? { ...p, accountId: item.categoryId! } : p)),
      ...(settles ? { status: 'confirmed' as const, reviewReason: null } : {}),
    });
    changed++;
  }
  return changed;
}

/** An entry that took its category from a recurring payment goes back to the usual categorising. */
async function unfile(transactionId: string): Promise<void> {
  const db = await getDb();
  const [tx] = loadTransactions(db, db.select().from(transactions).where(eq(transactions.id, transactionId)).all());
  if (!tx || tx.categoryReason !== 'recurring') return;
  writeTransaction(db, { ...tx, categoryReason: null, categoryRuleId: null });
  await recategoriseHistory({ only: (entry) => entry.id === transactionId });
}

/** Debits for the given entries, whatever their age. */
async function debitsOf(transactionIds: readonly string[]): Promise<Debit[]> {
  if (transactionIds.length === 0) return [];
  const db = await getDb();
  const all = db.select({ id: accounts.id, type: accounts.type }).from(accounts).all();
  const owned = ownedIds(all);
  const holdings = new Set(all.filter((a) => (HOLDING_TYPES as readonly string[]).includes(a.type)).map((a) => a.id));
  return loadTransactions(db, db.select().from(transactions).where(and(isNull(transactions.deletedAt), inArray(transactions.id, [...transactionIds]))).all())
    .map((tx) => debitOf(tx, (accountId) => owned.has(accountId), (accountId) => holdings.has(accountId)))
    .filter((d): d is Debit => d !== null);
}

/** Decision 0057: the recurring payment an entry is the last payment of, if any. */
export async function recurringPaidBy(transactionId: string): Promise<RecurringPayment | null> {
  return (await listRecurring()).find((item) => item.lastTransactionId === transactionId) ?? null;
}

export interface PaymentChoice {
  debit: Debit;
  accountName: string | null;
  /** The payee matches, so it is likely this payment. */
  likely: boolean;
}

/** Decision 0057: recent entries the user can pick as this payment's last payment. */
export async function paymentChoices(id: string): Promise<PaymentChoice[]> {
  const [item, items, debits] = await Promise.all([getRecurring(id), listRecurring(), recentDebits()]);
  if (!item) return [];
  const held = new Set(items.filter((other) => other.id !== id && other.lastTransactionId !== null).map((other) => other.lastTransactionId!));
  const db = await getDb();
  const names = new Map(db.select({ id: accounts.id, name: accounts.name }).from(accounts).all().map((a) => [a.id, a.name]));
  return paymentCandidates(item, debits, held).map((debit) => ({
    debit,
    accountName: names.get(debit.accountId) ?? null,
    likely: payeeMatches(item, debit) && amountClose(item.amount, debit.amount),
  }));
}

/**
 * Decision 0057: the user says this entry paid this recurring payment. It
 * becomes the last payment, the due date follows it, it takes the payment's
 * category, and any other payment that had counted it lets go of it.
 */
export async function linkEntry(id: string, transactionId: string): Promise<void> {
  const [item, [debit]] = await Promise.all([getRecurring(id), debitsOf([transactionId])]);
  if (!item) throw new Error('This recurring payment was deleted');
  if (!debit) throw new Error("This entry isn't money out from one of your accounts");
  for (const other of await listRecurring()) {
    if (other.id !== id && other.lastTransactionId === transactionId) await write(unlinkPayment(other, debit));
  }
  const previous = item.lastTransactionId;
  const linked = linkPayment(item, debit);
  // The entry linked before was wrong: never take it again, and let it be categorised as usual.
  const replaced = previous !== null && previous !== transactionId;
  await write(replaced ? { ...linked, notPaidBy: [...(linked.notPaidBy ?? []), previous] } : linked);
  if (replaced) await unfile(previous);
  if (linked.categoryId && (await paysIntoAccounts()).has(linked.categoryId)) await moveIntoInvestment([transactionId], linked.categoryId);
  else await fileUnder(linked, [transactionId]);
  await refreshRecurring();
  notifyLedgerChange();
}

/**
 * Decision 0057: the user says the entry counted as this payment's last
 * payment wasn't it. The due date it was counted for opens again, matching
 * never takes it again, and it is categorised as usual.
 */
export async function unlinkEntry(id: string): Promise<void> {
  const item = await getRecurring(id);
  if (!item?.lastTransactionId) return;
  const transactionId = item.lastTransactionId;
  const [debit] = await debitsOf([transactionId]);
  // An entry since deleted: forget it and keep the due date.
  await write(debit ? unlinkPayment(item, debit) : { ...item, lastTransactionId: null, notPaidBy: [...(item.notPaidBy ?? []), transactionId] });
  await unfile(transactionId);
  await refreshRecurring();
  notifyLedgerChange();
}

/** The user's own accounts, deleted ones included, so old debits still read as theirs. */
function ownedIds(rows: readonly { id: string; type: string }[]): Set<string> {
  const own = new Set<string>(OWN_TYPES);
  return new Set(rows.filter((a) => own.has(a.type)).map((a) => a.id));
}

/** Spending entries from the last HISTORY_DAYS, as debits, plus transfers into funds, deposits and loans (SIPs, RD instalments, EMIs). */
async function recentDebits(): Promise<Debit[]> {
  const db = await getDb();
  const from = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
  const rows = db
    .select()
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), inArray(transactions.kind, ['expense', 'transfer']), gte(transactions.occurredAt, from)))
    .all();
  const all = db.select({ id: accounts.id, type: accounts.type }).from(accounts).all();
  const owned = ownedIds(all);
  const holdings = new Set(all.filter((a) => (HOLDING_TYPES as readonly string[]).includes(a.type)).map((a) => a.id));
  return loadTransactions(db, rows)
    .map((tx) => debitOf(tx, (accountId) => owned.has(accountId), (accountId) => holdings.has(accountId)))
    .filter((d): d is Debit => d !== null);
}

/** A debit's category, unless it is one of the "uncategorised" fallbacks. */
async function realCategories(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const db = await getDb();
  return new Set(
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(inArray(accounts.id, [...ids]), sql`${accounts.categoryKey} is not null`))
      .all()
      .map((row) => row.id),
  );
}

let refreshing: Promise<number> | null = null;

/**
 * REC-1 and REC-4: marks occurrences paid from new debits, proposes newly
 * detected recurring payments, then reschedules reminders. Safe to run often;
 * concurrent calls share one run. Returns how many rows changed.
 */
export function refreshRecurring(): Promise<number> {
  refreshing ??= (async () => {
    try {
      const debits = await recentDebits();
      const items = await listRecurring();
      let changed = 0;
      // A debit pays one payment only. Payments already settled by it keep it.
      const taken = new Set(items.map((item) => item.lastTransactionId).filter((id): id is string => id !== null));
      const investments = await paysIntoAccounts();
      for (const item of items) {
        const { item: settled, paid } = settleRecurring(item, debits, taken);
        if (paid.length === 0) continue;
        await write(settled);
        changed++;
        // Decision 0042: a payment into an RD, PPF or fund moves its debits into it.
        if (settled.categoryId && investments.has(settled.categoryId)) await moveIntoInvestment(paid.map((d) => d.transactionId), settled.categoryId);
        // Decision 0057: a spending one gives its debits its category.
        else await fileUnder(settled, paid.map((d) => d.transactionId));
      }
      changed += await linkAutopays((await listRecurring()).filter((item) => item.origin === 'pre_debit'));
      const all = await listRecurring();
      const proposals = detectRecurring(debits, all, today());
      const categories = await realCategories(proposals.map((p) => p.categoryId).filter((id): id is string => id !== null));
      for (const proposal of proposals) {
        await write({
          ...proposal,
          categoryId: proposal.categoryId && categories.has(proposal.categoryId) ? proposal.categoryId : null,
          status: 'proposed',
          origin: 'history',
          mandateRef: null,
        });
        changed++;
      }
      await scheduleReminders();
      if (changed > 0) notifyLedgerChange();
      return changed;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * REC-1: a pre-debit (autopay) notice updates or starts a recurring payment.
 * Only the parsed fields arrive here, never the message text. Called by capture.
 */
export async function applyPreDebitNotice(notice: ParsedPreDebit): Promise<void> {
  const db = await getDb();
  const own = db
    .select()
    .from(accounts)
    .where(isNull(accounts.deletedAt))
    .all()
    .filter((a) => institutionBank(a.institution) === notice.bank && a.last4 !== null && notice.accountLast !== null && digitsMatch(a.last4, notice.accountLast));
  const card = notice.instrument === 'credit_card' || notice.instrument === 'card';
  const account = own.find((a) => (card ? a.type === 'credit_card' : a.type === 'bank')) ?? own[0];
  const result = applyPreDebit(await listRecurring(), notice, account?.id ?? null);
  if (!result) return;
  await write('update' in result ? result.update : result.create);
  await refreshRecurring();
  notifyLedgerChange();
}

export interface UpcomingPayment {
  item: RecurringPayment;
  /** Days until due; negative once the due date has passed. */
  days: number;
  overdue: boolean;
  accountName: string | null;
  /** REC-3: how much the paying account looks short by, when it does. */
  short: Paise | null;
}

/** Whether an account is money owed (a card, a loan or a custom liability type), where "short" doesn't apply. */
async function liabilityIds(balances: readonly AccountBalance[]): Promise<Set<string>> {
  const db = await getDb();
  const liabilityTypes = new Set(
    db
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(eq(accountTypes.class, 'liability'))
      .all()
      .map((t) => t.id),
  );
  return new Set(
    balances
      .filter((b) => LIABILITY_TYPES.has(b.account.type) || (b.account.accountTypeId !== null && liabilityTypes.has(b.account.accountTypeId)))
      .map((b) => b.account.id),
  );
}

async function upcomingOf(items: readonly RecurringPayment[], balances: readonly AccountBalance[], on: DateKey): Promise<UpcomingPayment[]> {
  const byId = new Map(balances.map((b) => [b.account.id, b]));
  const liabilities = await liabilityIds(balances);
  // Decision 0063: an overdue payment may never come (cancelled, paid elsewhere), so it doesn't add to "may be short".
  const ahead = items.filter((item) => !dueState(item, on).overdue);
  return items
    .filter((item) => item.status === 'active')
    .map((item) => {
      const account = item.accountId ? byId.get(item.accountId) : undefined;
      return {
        item,
        ...dueState(item, on),
        accountName: account?.account.name ?? null,
        short: shortfall(item, ahead, account && { balance: account.balance, liability: liabilities.has(account.account.id) }),
      };
    })
    .sort((a, b) => a.days - b.days);
}

/** Active payments due within `withinDays`, overdue ones first. */
export async function upcomingPayments(withinDays = 7): Promise<UpcomingPayment[]> {
  const [items, balances] = await Promise.all([listRecurring(), listAccountBalances()]);
  return (await upcomingOf(items, balances, today())).filter((u) => u.days <= withinDays);
}

export async function recurringOverview(): Promise<{ upcoming: UpcomingPayment[]; proposed: RecurringPayment[]; paused: RecurringPayment[] }> {
  const [items, balances] = await Promise.all([listRecurring(), listAccountBalances()]);
  return {
    upcoming: await upcomingOf(items, balances, today()),
    proposed: items.filter((item) => item.status === 'proposed'),
    paused: items.filter((item) => item.status === 'paused'),
  };
}

/** "Today", "Tomorrow", "In 3 days", "2 days ago". */
export function dueLabel(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
}

/**
 * REC-3: local reminders 3 days and 1 day before each active payment, with a
 * warning when the paying account looks short. Rebuilt from scratch each time,
 * so edits, payments and new balances are always reflected.
 */
export async function scheduleReminders(): Promise<void> {
  const [items, balances] = await Promise.all([listRecurring(), listAccountBalances()]);
  await cancelScheduled(REMINDER_PREFIX);
  const on = today();
  for (const upcoming of await upcomingOf(items, balances, on)) {
    const { item, short, accountName } = upcoming;
    const currency = item.currency ?? homeCurrency();
    for (const before of REMINDER_DAYS) {
      const day = addDays(item.nextDue, -before);
      if (daysBetween(on, day) < 0) continue;
      const at = startOfDate(day);
      at.setHours(REMINDER_HOUR);
      const when = before === 1 ? 'tomorrow' : `in ${before} days`;
      await notifyAt({
        id: `${REMINDER_PREFIX}${item.id}:${before}`,
        channel: 'reminders',
        at,
        title: `${item.name}: ${formatAmount(item.amount, currency)} due ${when}`,
        body: short
          ? `${accountName} may be short by ${formatAmount(short, currency)}. Top it up before then.`
          : accountName
            ? `It will be paid from ${accountName}.`
            : 'Tap to see it in Money Plant.',
        data: { url: `/recurring/${item.id}` },
      });
    }
  }
}
