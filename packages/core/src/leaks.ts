// HOME-5 (decision 0059): "Worth a look", the leak finder. Plain rules over
// the phone's own entries and recurring payments; no model finds anything.
// AI can only name a cryptic payee on a note (AI-3), on the phone's side.

import { paise, type Paise } from './money';
import { addDays, daysBetween, type Cadence, type DateKey } from './schedule';

export interface LeakEntry {
  id: string;
  /** The phone's day of the entry. */
  date: DateKey;
  /** ISO time, for "two minutes apart". */
  at: string;
  /** In the home currency, positive. */
  amount: Paise;
  direction: 'debit' | 'credit';
  /** A transfer between the user's own accounts or into a holding: never a leak. */
  transfer: boolean;
  accountId: string | null;
  /** The account's own currency, and the currency the bank charged in. */
  accountCurrency: string;
  currency: string;
  /** Normalised payee (merchant name or UPI ID), for matching; null when unknown. */
  payee: string | null;
  /** The payee as the bank wrote it, for the note. */
  payeeName: string | null;
  /** The parser marked it as a bank fee or charge (from the SMS, on the phone). */
  fee: boolean;
  /** The entry's standard category key, if any ("fees", "loans.card_charges"). */
  categoryKey: string | null;
}

export interface LeakRecurring {
  id: string;
  name: string;
  /** In the home currency. */
  amount: Paise;
  cadence: Cadence;
  /** A subscription the user may have forgotten: streaming, apps, a gym. */
  subscription: boolean;
  /** The entries that paid it, newest first, in the home currency. */
  payments: { id: string; date: DateKey; amount: Paise }[];
}

export type Leak =
  | { kind: 'price_up'; key: string; date: DateKey; recurringId: string; name: string; before: Paise; now: Paise; entryIds: string[] }
  | { kind: 'twice'; key: string; date: DateKey; payee: string; amount: Paise; entryIds: string[] }
  | { kind: 'fees'; key: string; date: DateKey; quarter: string; total: Paise; count: number; entryIds: string[] }
  | { kind: 'still_paying'; key: string; date: DateKey; recurringId: string; name: string; amount: Paise; cadence: Cadence; yearly: Paise; entryIds: string[] }
  | { kind: 'new_currency'; key: string; date: DateKey; currency: string; payee: string; amount: Paise; entryIds: string[] }
  | { kind: 'big_first'; key: string; date: DateKey; payee: string; amount: Paise; entryIds: string[] };

/** A price counts as up when more than this share above the usual. */
export const PRICE_UP_SHARE = 0.05;
/** ...and by at least this many minor units (₹10), so rounding never shows. */
const PRICE_UP_MIN = 1000;
/** Two debits this close, same payee, amount and account, look like one charge taken twice. */
export const TWICE_MINUTES = 10;
/** A first payment counts as big at or above this share of the user's debits. */
const BIG_PERCENTILE = 0.95;
/** ...measured over this many days, with at least this many debits. */
const BIG_LOOKBACK_DAYS = 90;
const BIG_MIN_DEBITS = 20;
/** A payee is new only when the ledger reaches at least this far back before it. */
const NEW_PAYEE_HISTORY_DAYS = 60;
/** Standard categories that are bank charges. */
const FEE_KEYS = new Set(['fees', 'loans.card_charges']);

const YEARLY_FACTOR: Record<Cadence, number> = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };

/** "2026-Q4", and the first day of that quarter. */
export function quarterOf(date: DateKey): { name: string; start: DateKey } {
  const year = Number(date.slice(0, 4));
  const q = Math.floor((Number(date.slice(5, 7)) - 1) / 3);
  return { name: `${year}-Q${q + 1}`, start: `${year}-${String(q * 3 + 1).padStart(2, '0')}-01` };
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

/** True when the entry is a bank charge: the SMS said so, or its category is a fees category. */
export const isFee = (e: Pick<LeakEntry, 'fee' | 'categoryKey' | 'direction'>): boolean =>
  e.direction === 'debit' && (e.fee || (e.categoryKey !== null && FEE_KEYS.has(e.categoryKey)));

/**
 * Every finding worth a look, newest first and largest first within a day.
 * `dismissed` holds the keys the user answered "This is fine" to.
 */
export function findLeaks(input: { today: DateKey; entries: readonly LeakEntry[]; recurring: readonly LeakRecurring[]; dismissed: ReadonlySet<string> }): Leak[] {
  const { today } = input;
  const found: Leak[] = [];
  const spends = input.entries.filter((e) => e.direction === 'debit' && !e.transfer).sort((a, b) => a.at.localeCompare(b.at));

  // A recurring payment whose price went up.
  for (const r of input.recurring) {
    if (r.payments.length < 4) continue;
    const [latest, ...older] = r.payments;
    const usual = median(older.slice(0, 3).map((p) => p.amount));
    if (latest!.amount > usual * (1 + PRICE_UP_SHARE) && latest!.amount - usual >= PRICE_UP_MIN) {
      found.push({ kind: 'price_up', key: `price:${r.id}:${latest!.amount}`, date: latest!.date, recurringId: r.id, name: r.name, before: paise(usual), now: latest!.amount, entryIds: [latest!.id] });
    }
  }

  // The same charge twice within minutes, which dedupe kept apart.
  const seen = new Set<string>();
  for (let i = 0; i < spends.length; i++) {
    const a = spends[i]!;
    if (!a.payee || seen.has(a.id)) continue;
    for (let j = i + 1; j < spends.length; j++) {
      const b = spends[j]!;
      const minutes = (Date.parse(b.at) - Date.parse(a.at)) / 60_000;
      if (minutes > TWICE_MINUTES) break;
      if (b.payee === a.payee && b.amount === a.amount && b.accountId === a.accountId) {
        seen.add(b.id);
        found.push({ kind: 'twice', key: `twice:${a.payee}`, date: b.date, payee: a.payeeName ?? a.payee, amount: a.amount, entryIds: [a.id, b.id] });
        break;
      }
    }
  }

  // Bank charges this quarter.
  const quarter = quarterOf(today);
  const fees = spends.filter((e) => e.date >= quarter.start && e.date <= today && isFee(e));
  if (fees.length > 0) {
    found.push({
      kind: 'fees',
      key: `fees:${quarter.name}`,
      date: fees[fees.length - 1]!.date,
      quarter: quarter.name,
      total: paise(fees.reduce((s, e) => s + e.amount, 0)),
      count: fees.length,
      entryIds: fees.map((e) => e.id),
    });
  }

  // Once a quarter, the yearly cost of each subscription still being paid.
  for (const r of input.recurring) {
    if (!r.subscription || r.payments.length === 0) continue;
    const last = r.payments[0]!;
    if (daysBetween(last.date, today) > 45 && r.cadence !== 'quarterly' && r.cadence !== 'yearly') continue;
    found.push({
      kind: 'still_paying',
      key: `still:${r.id}:${quarter.name}`,
      date: quarter.start,
      recurringId: r.id,
      name: r.name,
      amount: r.amount,
      cadence: r.cadence,
      yearly: paise(r.amount * YEARLY_FACTOR[r.cadence]),
      entryIds: r.payments.map((p) => p.id),
    });
  }

  // The first charge in a foreign currency on an account or card.
  const currencies = new Map<string, Set<string>>();
  for (const e of spends) {
    if (!e.accountId) continue;
    const held = currencies.get(e.accountId) ?? new Set<string>();
    if (e.currency !== e.accountCurrency && !held.has(e.currency)) {
      found.push({ kind: 'new_currency', key: `currency:${e.accountId}:${e.currency}`, date: e.date, currency: e.currency, payee: e.payeeName ?? '', amount: e.amount, entryIds: [e.id] });
    }
    held.add(e.currency);
    currencies.set(e.accountId, held);
  }

  // A big first payment to a payee never paid before.
  const earliest = spends[0]?.date ?? today;
  const firstSeen = new Map<string, LeakEntry>();
  for (const e of spends) if (e.payee && !firstSeen.has(e.payee)) firstSeen.set(e.payee, e);
  for (const e of firstSeen.values()) {
    if (daysBetween(earliest, e.date) < NEW_PAYEE_HISTORY_DAYS) continue;
    const before = spends.filter((s) => s.date < e.date && s.date >= addDays(e.date, -BIG_LOOKBACK_DAYS)).map((s) => s.amount as number);
    if (before.length < BIG_MIN_DEBITS) continue;
    const sorted = before.sort((a, b) => a - b);
    const threshold = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * BIG_PERCENTILE))]!;
    if (e.amount >= threshold) {
      found.push({ kind: 'big_first', key: `big:${e.id}`, date: e.date, payee: e.payeeName ?? e.payee!, amount: e.amount, entryIds: [e.id] });
    }
  }

  const amountOf = (l: Leak): number => ('amount' in l ? l.amount : 'total' in l ? l.total : l.now);
  return found
    .filter((l) => !input.dismissed.has(dismissKey(l)) && l.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || amountOf(b) - amountOf(a));
}

/**
 * What "This is fine" hides for good: that finding, or for a double charge
 * that payee (some split one order into two), or for a subscription its
 * yearly reminder, and for fees that quarter.
 */
export function dismissKey(leak: Leak): string {
  switch (leak.kind) {
    case 'twice':
      return leak.key;
    case 'still_paying':
      return `still:${leak.recurringId}`;
    default:
      return leak.key;
  }
}

/** Findings for Home: from the last 30 days, at most three. */
export function homeLeaks(leaks: readonly Leak[], today: DateKey, max = 3): Leak[] {
  const since = addDays(today, -30);
  return leaks.filter((l) => l.date >= since).slice(0, max);
}

/** Findings dated in a month, for its review. */
export function monthLeaks(leaks: readonly Leak[], month: string): Leak[] {
  return leaks.filter((l) => l.date.slice(0, 7) === month);
}
