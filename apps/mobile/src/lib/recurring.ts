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
  applyPreDebit,
  debitOf,
  detectRecurring,
  digitsMatch,
  dueState,
  institutionBank,
  settleRecurring,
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
import { loadTransactions } from './ledger-store';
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
  };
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
  return items
    .filter((item) => item.status === 'active')
    .map((item) => {
      const account = item.accountId ? byId.get(item.accountId) : undefined;
      return {
        item,
        ...dueState(item, on),
        accountName: account?.account.name ?? null,
        short: shortfall(item, items, account && { balance: account.balance, liability: liabilities.has(account.account.id) }),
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
