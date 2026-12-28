import {
  CADENCE_DAYS,
  addDays,
  addMonthsToDate,
  daysBetween,
  dateOf,
  nextOccurrence,
  type Cadence,
  type CurrencyCode,
  type DateKey,
  type Paise,
} from '@money-plant/core';
import { normaliseMerchant } from '@money-plant/categoriser';
import type { ParsedPreDebit, ParsedTransaction } from '@money-plant/parser';
import { GENERIC_PAYEE } from '@money-plant/parser';
import type { LedgerPosting, LedgerTransaction } from './types';

/** A recurring payment the user tracks: an autopay, EMI, rent or subscription (REC-1 to REC-4). */
export interface RecurringPayment {
  id: string;
  /** What the user calls it, "Netflix". */
  name: string;
  /** Payee UPI ID; a debit to it is this payment. */
  vpa: string | null;
  /** Normalised merchant name (normaliseMerchant); a debit whose payee matches it is this payment. */
  merchant: string | null;
  /** Expected amount. A debit within AMOUNT_TOLERANCE of it counts. */
  amount: Paise;
  /** The amount's currency, the paying account's (decision 0017). INR when left out. */
  currency?: CurrencyCode;
  cadence: Cadence;
  /** Day of the month it is due, for monthly and longer cadences. */
  anchorDay: number | null;
  nextDue: DateKey;
  /** The account or card it is paid from, when known; used for the "might be short" warning. */
  accountId: string | null;
  categoryId: string | null;
  /** proposed: detected and waiting for the user. declined: the user said no, so it isn't proposed again. */
  status: 'active' | 'paused' | 'proposed' | 'declined';
  origin: 'manual' | 'history' | 'pre_debit';
  mandateRef: string | null;
  /** When the last occurrence was paid, and the entry that paid it (REC-4). */
  lastPaidAt: string | null;
  lastTransactionId: string | null;
  /** Decision 0057: entries the user said didn't pay this, so matching never takes them. */
  notPaidBy?: readonly string[];
}

/**
 * Matching rule "Recurring match": within 3 days of the due date and 10% of
 * the amount. Decision 0063 widens it for a debit whose payee matches (see
 * LATE_DAYS and PRICE_CHANGE_RANGE).
 */
export const DUE_WINDOW_DAYS = 3;
export const AMOUNT_TOLERANCE = 0.1;

/** A debit from one of the user's accounts, as recurring detection and matching see it. */
export interface Debit {
  transactionId: string;
  occurredAt: string;
  /** Positive. */
  amount: Paise;
  /** Payee as shown on the entry. */
  label: string | null;
  vpa: string | null;
  merchant: string | null;
  accountId: string;
  categoryId: string | null;
}

/**
 * Reads a spending entry as a debit: two postings, money leaving one of the
 * user's accounts. Transfers, splits and income are not recurring payments.
 */
export function debitOf(
  tx: LedgerTransaction,
  isOwned: (accountId: string) => boolean,
  /** Holdings a recurring payment pays into (a fund, deposit or loan): a transfer to one counts as its payment. */
  isHolding: (accountId: string) => boolean = () => false,
): Debit | null {
  if (tx.postings.length !== 2) return null;
  let own: LedgerPosting | undefined;
  let other: LedgerPosting | undefined;
  if (tx.kind === 'expense') {
    own = tx.postings.find((p) => isOwned(p.accountId));
    other = tx.postings.find((p) => !isOwned(p.accountId));
  } else if (tx.kind === 'transfer') {
    // A SIP, RD instalment or EMI turned into a transfer still pays its recurring payment.
    other = tx.postings.find((p) => p.amount > 0 && isHolding(p.accountId));
    own = tx.postings.find((p) => p.amount < 0 && p !== other);
  } else return null;
  if (!own || !other || own.amount >= 0) return null;
  const sms = tx.sources.find((s) => s.kind === 'sms')?.parsedFields as Partial<ParsedTransaction> | undefined;
  const vpa = sms?.vpa ?? null;
  return {
    transactionId: tx.id,
    occurredAt: tx.occurredAt,
    amount: -own.amount as Paise,
    label: tx.counterparty,
    vpa,
    merchant: tx.counterparty ? normaliseMerchant(tx.counterparty) : vpa ? normaliseMerchant(vpa) : null,
    accountId: own.accountId,
    categoryId: other.accountId,
  };
}

export function amountClose(expected: Paise, actual: Paise): boolean {
  return Math.abs(actual - expected) <= expected * AMOUNT_TOLERANCE;
}

/**
 * One normalised name holds the other, ignoring spaces: "google play" matches
 * "google play store", "googleplay" and "google playstore". Plain containment,
 * never a spelling guess, so "google pay" doesn't match "google play". Names
 * under 4 letters must match exactly.
 */
function namesMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = [a.replace(/ /g, ''), b.replace(/ /g, '')].sort((x, y) => x.length - y.length) as [string, string];
  return short.length >= 4 && long.includes(short);
}

export function payeeMatches(item: Pick<RecurringPayment, 'vpa' | 'merchant'>, debit: Pick<Debit, 'vpa' | 'merchant'>): boolean {
  if (item.vpa && debit.vpa) return item.vpa === debit.vpa;
  return item.merchant !== null && debit.merchant !== null && namesMatch(item.merchant, debit.merchant);
}

export interface Settlement {
  item: RecurringPayment;
  /** Debits that paid an occurrence, oldest first. */
  paid: Debit[];
}

/**
 * A debit within 100 minor units of the amount (₹1 for rupees) counts as this
 * payment even when its payee is printed differently.
 */
export const EXACT_AMOUNT_TOLERANCE = 100;

/**
 * Decision 0063: a debit whose payee matches may come this many days after
 * the due date (rent paid on the 6th for the 1st). Weekly payments keep the
 * 3-day window, since a week later is the next payment.
 */
export const LATE_DAYS = 10;

/**
 * Decision 0063: a debit whose payee matches pays the payment at a new price
 * when it is between half and twice the expected amount (Netflix from ₹499
 * to ₹649), as long as no debit near the old amount fits.
 */
export const PRICE_CHANGE_RANGE = { min: 0.5, max: 2 } as const;

/** Whether a debit on `date` falls in the window of the occurrence due on `due`. */
function inWindow(item: Pick<RecurringPayment, 'cadence'>, due: DateKey, date: DateKey, payeeMatched: boolean): boolean {
  const late = daysBetween(due, date);
  const lateLimit = payeeMatched && item.cadence !== 'weekly' ? LATE_DAYS : DUE_WINDOW_DAYS;
  return late >= -DUE_WINDOW_DAYS && late <= lateLimit;
}

/** Whether an amount is a plausible new price for the payment. */
export function priceChangeFits(expected: Paise, actual: Paise): boolean {
  return actual >= expected * PRICE_CHANGE_RANGE.min && actual <= expected * PRICE_CHANGE_RANGE.max;
}

/**
 * REC-4: marks occurrences paid from matching debits and moves the due date
 * forward, as many times as debits allow (an import may cover several months).
 * A debit matches by payee, or, when no debit's payee matches, as the only
 * debit of the same amount (within EXACT_AMOUNT_TOLERANCE) from the payment's own account inside
 * the due window: banks often print an autopay's payee differently on the
 * notice and on the debit. Debits in `taken` (paid another payment already)
 * are skipped, and the ones used here are added to it.
 *
 * Decision 0063: a payee match may also be up to LATE_DAYS late, or at a new
 * price (the payment then takes the new amount). When an occurrence was
 * missed (skipped, or paid outside the app), a payee match near a later
 * occurrence pays that one, so the payment never stays stuck on an old date.
 * Idempotent: a debit at or before the last paid one is never used again.
 */
export function settleRecurring(item: RecurringPayment, debits: readonly Debit[], taken: Set<string> = new Set()): Settlement {
  if (item.status !== 'active') return { item, paid: [] };
  let next = item;
  const paid: Debit[] = [];
  for (;;) {
    const open = debits.filter(
      (d) =>
        !taken.has(d.transactionId) &&
        !next.notPaidBy?.includes(d.transactionId) &&
        d.transactionId !== next.lastTransactionId &&
        (next.lastPaidAt === null || Date.parse(d.occurredAt) > Date.parse(next.lastPaidAt)),
    );
    const byPayee = open.filter((d) => payeeMatches(next, d));
    const near = (due: DateKey) => byPayee.filter((d) => inWindow(next, due, dateOf(d.occurredAt), true));
    const priced = (list: readonly Debit[]) => {
      const close = list.filter((d) => amountClose(next.amount, d.amount));
      if (close.length > 0) return close;
      // A new price only when it is the one payee match there: a shop's other charges stay out.
      const changed = list.filter((d) => priceChangeFits(next.amount, d.amount));
      return changed.length === 1 && list.length === 1 ? changed : [];
    };
    let due = next.nextDue;
    let candidates = priced(near(due));
    // Decision 0057: amount alone is trusted only where the payee can't be: a bank's autopay notice
    // (which often names the payee differently from the debit) or a payment with no payee set.
    if (candidates.length === 0 && next.accountId !== null && amountAloneCounts(next)) {
      const same = open.filter(
        (d) => d.accountId === next.accountId && inWindow(next, due, dateOf(d.occurredAt), false) && Math.abs(d.amount - next.amount) <= EXACT_AMOUNT_TOLERANCE,
      );
      if (same.length === 1) candidates = same;
    }
    // Decision 0063: an occurrence was missed; the earliest payee match near a later one pays that one.
    if (candidates.length === 0) {
      const later = byPayee
        .map((d) => ({ d, occurrence: occurrenceNear(next, dateOf(d.occurredAt)) }))
        .filter(({ d, occurrence }) => occurrence > next.nextDue && inWindow(next, occurrence, dateOf(d.occurredAt), true))
        .sort((a, b) => a.occurrence.localeCompare(b.occurrence) || Date.parse(a.d.occurredAt) - Date.parse(b.d.occurredAt));
      const first = later[0];
      if (first) {
        due = first.occurrence;
        candidates = priced(near(due));
      }
    }
    if (candidates.length === 0) return { item: next, paid };
    // From the payment's own account first, then nearest the due date.
    const distance = (d: Debit) => (next.accountId !== null && d.accountId !== next.accountId ? 1000 : 0) + Math.abs(daysBetween(due, dateOf(d.occurredAt)));
    const best = candidates.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    taken.add(best.transactionId);
    paid.push(best);
    next = {
      ...next,
      nextDue: nextOccurrence(due, next.cadence, next.anchorDay),
      lastPaidAt: best.occurredAt,
      lastTransactionId: best.transactionId,
      // Decision 0063: a payee match at another price is the payment's new price.
      ...(amountClose(next.amount, best.amount) ? {} : { amount: best.amount }),
      // Decision 0042: a payment an older notice saved as "Autopay" takes the debit's payee.
      ...(isGenericName(next) && best.merchant && !GENERIC_PAYEE.test(best.merchant) ? { name: best.label ?? best.merchant, merchant: best.merchant } : {}),
    };
  }
}

/** Whether a debit of the same amount from the same account may pay this without its payee matching. */
function amountAloneCounts(item: Pick<RecurringPayment, 'origin' | 'vpa' | 'merchant'>): boolean {
  return item.origin === 'pre_debit' || (item.vpa === null && item.merchant === null);
}

const CADENCE_MONTHS: Record<Exclude<Cadence, 'weekly'>, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/**
 * The due date on this payment's schedule nearest `date`: the occurrence a
 * payment made on that day paid, early or late.
 */
export function occurrenceNear(item: Pick<RecurringPayment, 'nextDue' | 'cadence' | 'anchorDay'>, date: DateKey): DateKey {
  if (item.cadence === 'weekly') return addDays(item.nextDue, Math.round(daysBetween(item.nextDue, date) / 7) * 7);
  const step = CADENCE_MONTHS[item.cadence];
  const [y1, m1] = item.nextDue.split('-').map(Number) as [number, number];
  const [y2, m2] = date.split('-').map(Number) as [number, number];
  const k = Math.round(((y2 - y1) * 12 + (m2 - m1)) / step);
  const onAnchor = (months: number) => {
    const shifted = addMonthsToDate(`${item.nextDue.slice(0, 8)}01` as DateKey, months);
    const lastDay = new Date(Number(shifted.slice(0, 4)), Number(shifted.slice(5, 7)), 0).getDate();
    const day = Math.min(item.anchorDay ?? Number(item.nextDue.slice(8)), lastDay);
    return `${shifted.slice(0, 8)}${String(day).padStart(2, '0')}` as DateKey;
  };
  return [k - 1, k, k + 1]
    .map((n) => onAnchor(n * step))
    .reduce((a, b) => (Math.abs(daysBetween(b, date)) < Math.abs(daysBetween(a, date)) ? b : a));
}

/**
 * Decision 0057: the user says this entry paid the payment. It becomes the
 * last payment, and the next due date is the one after the occurrence it paid,
 * so a payment linked by hand never moves the date on twice.
 */
export function linkPayment(item: RecurringPayment, debit: Pick<Debit, 'transactionId' | 'occurredAt'>): RecurringPayment {
  const paid = occurrenceNear(item, dateOf(debit.occurredAt));
  return {
    ...item,
    nextDue: nextOccurrence(paid, item.cadence, item.anchorDay),
    lastPaidAt: debit.occurredAt,
    lastTransactionId: debit.transactionId,
    notPaidBy: (item.notPaidBy ?? []).filter((id) => id !== debit.transactionId),
  };
}

/**
 * Decision 0057: the user says this entry didn't pay the payment. The
 * occurrence it was counted for is open again, and matching never takes the
 * entry again.
 */
export function unlinkPayment(item: RecurringPayment, debit: Pick<Debit, 'transactionId' | 'occurredAt'>): RecurringPayment {
  const linked = item.lastTransactionId === debit.transactionId;
  return {
    ...item,
    ...(linked ? { nextDue: occurrenceNear(item, dateOf(debit.occurredAt)), lastPaidAt: null, lastTransactionId: null } : {}),
    notPaidBy: [...new Set([...(item.notPaidBy ?? []), debit.transactionId])],
  };
}

/**
 * Decision 0057: entries that could be this payment, for the user to pick
 * from: the payee or the amount fits. Ones that fit both come first, then the
 * newest. Entries another payment holds are left out.
 */
export function paymentCandidates(item: RecurringPayment, debits: readonly Debit[], heldByOthers: ReadonlySet<string>, limit = 12): Debit[] {
  const score = (d: Debit) => (payeeMatches(item, d) ? 2 : 0) + (amountClose(item.amount, d.amount) ? 1 : 0);
  return debits
    .filter((d) => !heldByOthers.has(d.transactionId) && !item.notPaidBy?.includes(d.transactionId) && score(d) > 0)
    .sort((a, b) => score(b) - score(a) || Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .slice(0, limit);
}

/** Gap bands, in days, that count as each cadence, and how many payments it takes to believe it. */
const BANDS: readonly { cadence: Cadence; min: number; max: number; count: number }[] = [
  { cadence: 'weekly', min: 5, max: 9, count: 4 },
  { cadence: 'monthly', min: 25, max: 35, count: 3 },
  { cadence: 'quarterly', min: 80, max: 100, count: 3 },
];

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

export type RecurringProposal = Omit<RecurringPayment, 'id' | 'status' | 'origin' | 'mandateRef'>;

/**
 * REC-1: finds payees paid on a steady rhythm for a steady amount, such as a
 * subscription, rent or an EMI. Every gap between payments must fit one
 * cadence, so a merchant paid at random (Swiggy, Amazon) never qualifies.
 * Payees that `known` already covers, in any status, are skipped.
 */
export function detectRecurring(
  debits: readonly Debit[],
  known: readonly Pick<RecurringPayment, 'vpa' | 'merchant'>[],
  today: DateKey,
): RecurringProposal[] {
  const groups = new Map<string, Debit[]>();
  for (const debit of debits) {
    const key = debit.vpa ?? debit.merchant;
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), debit]);
  }
  const proposals: RecurringProposal[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
    const last = sorted[sorted.length - 1]!;
    if (known.some((item) => payeeMatches(item, last))) continue;
    const dates = sorted.map((d) => dateOf(d.occurredAt));
    const gaps = dates.slice(1).map((date, i) => daysBetween(dates[i]!, date));
    const band = BANDS.find((b) => sorted.length >= b.count && gaps.every((gap) => gap >= b.min && gap <= b.max));
    if (!band) continue;
    const typical = median(sorted.map((d) => d.amount)) as Paise;
    if (!sorted.every((d) => amountClose(typical, d.amount))) continue;
    // Still running: the last payment is no more than one and a half periods ago.
    if (daysBetween(dates[dates.length - 1]!, today) > CADENCE_DAYS[band.cadence] * 1.5) continue;
    const anchorDay = band.cadence === 'weekly' ? null : median(dates.map((d) => Number(d.slice(8))));
    let nextDue = nextOccurrence(dates[dates.length - 1]!, band.cadence, anchorDay);
    while (daysBetween(nextDue, today) > DUE_WINDOW_DAYS) nextDue = nextOccurrence(nextDue, band.cadence, anchorDay);
    proposals.push({
      name: last.label ?? last.vpa ?? 'Recurring payment',
      vpa: last.vpa,
      merchant: last.merchant,
      amount: last.amount,
      cadence: band.cadence,
      anchorDay,
      nextDue,
      accountId: last.accountId,
      categoryId: last.categoryId,
      lastPaidAt: last.occurredAt,
      lastTransactionId: last.transactionId,
    });
  }
  return proposals;
}

/**
 * REC-1: a pre-debit notice updates the matching recurring payment's due date
 * and amount, or describes a new one. The bank sends one for every mandate
 * debit, so a new one starts active, as a monthly guess the user can change.
 */
export function applyPreDebit(
  items: readonly RecurringPayment[],
  notice: ParsedPreDebit,
  accountId: string | null,
): { update: RecurringPayment } | { create: Omit<RecurringPayment, 'id'> } | null {
  const merchant = notice.payee ? normaliseMerchant(notice.payee) : null;
  const live = items.filter((item) => item.status !== 'declined');
  const match =
    (notice.mandateRef ? live.find((item) => item.mandateRef === notice.mandateRef) : undefined) ??
    (merchant ? live.find((item) => payeeMatches(item, { vpa: null, merchant })) : undefined) ??
    // An older notice read the mandate word as the payee ("autopay"): the same account and amount is that payment.
    (merchant !== null && accountId !== null
      ? live.find((item) => isGenericName(item) && item.accountId === accountId && amountClose(item.amount, notice.amount))
      : undefined) ??
    // No payee printed: the same account and amount is the best guess.
    (merchant === null && accountId !== null
      ? live.find((item) => item.accountId === accountId && amountClose(item.amount, notice.amount))
      : undefined);
  if (match) {
    // An occurrence already paid on or after this date means the notice is about one we've seen.
    if (match.lastPaidAt && dateOf(match.lastPaidAt) >= notice.dueDate) return null;
    return {
      update: {
        ...match,
        nextDue: notice.dueDate,
        amount: notice.amount,
        ...(isGenericName(match) && notice.payee ? { name: notice.payee, merchant } : {}),
        mandateRef: match.mandateRef ?? notice.mandateRef,
        accountId: match.accountId ?? accountId,
        // The bank confirmed it is live; a suggestion becomes a tracked payment.
        status: match.status === 'proposed' ? 'active' : match.status,
      },
    };
  }
  if (!notice.payee && !notice.mandateRef) return null;
  return {
    create: {
      name: notice.payee ?? 'Autopay',
      vpa: null,
      merchant,
      amount: notice.amount,
      cadence: 'monthly',
      anchorDay: Number(notice.dueDate.slice(8)),
      nextDue: notice.dueDate,
      accountId,
      categoryId: null,
      status: 'active',
      origin: 'pre_debit',
      mandateRef: notice.mandateRef,
      lastPaidAt: null,
      lastTransactionId: null,
    },
  };
}

/** A payment named after the mandate itself ("Autopay"), before notices named the payee. */
function isGenericName(item: Pick<RecurringPayment, 'name' | 'merchant'>): boolean {
  return GENERIC_PAYEE.test(item.name.trim()) && (item.merchant === null || GENERIC_PAYEE.test(item.merchant));
}

/** Where a payment stands on `today`, for lists and reminders. */
export function dueState(item: Pick<RecurringPayment, 'nextDue'>, today: DateKey): { days: number; overdue: boolean } {
  const days = daysBetween(today, item.nextDue);
  return { days, overdue: days < -DUE_WINDOW_DAYS };
}

/**
 * REC-3: how much an account would be short when this payment is due, counting
 * every active payment due from the same account up to that day. Null when
 * the balance covers it, or the account is a card or loan (no balance to run out).
 */
export function shortfall(
  item: Pick<RecurringPayment, 'id' | 'accountId' | 'nextDue'>,
  items: readonly Pick<RecurringPayment, 'id' | 'accountId' | 'nextDue' | 'amount' | 'status'>[],
  account: { balance: Paise; liability: boolean } | undefined,
): Paise | null {
  if (!item.accountId || !account || account.liability) return null;
  const due = items
    .filter((other) => other.status === 'active' && other.accountId === item.accountId && other.nextDue <= item.nextDue)
    .reduce((sum, other) => sum + other.amount, 0);
  return account.balance < due ? ((due - account.balance) as Paise) : null;
}
