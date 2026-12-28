// HOME-7 (decision 0064): fraud rescue. The rules that decide how much of an
// unauthorised debit the customer bears, by the debit's own date, the
// deadline to report it for zero liability, the complaint text, and the plain
// checks that ask "Was this you?" at capture. Guidance with its source, never
// legal advice; the table is checked each year.

import { addDays, daysBetween, startOfDate, type DateKey } from './schedule';
import type { Paise } from './money';

export interface RescueRule {
  /** First debit date the rule covers. */
  from: DateKey;
  /** Directions the rule comes from, shown on the rescue screen. */
  source: string;
  /** How the zero-liability window is counted. */
  window: { days: number; count: 'working' | 'calendar' };
  /** One line on what happens after the window. */
  after: string;
  /** Days the bank has to decide, from the complaint. */
  decisionDays: number;
  /** Days the bank has to decide a cross-border fraud, when different. */
  decisionDaysCrossBorder: number | null;
  /** How soon the money should be credited back for now, while the bank decides. */
  provisionalCredit: { days: number; count: 'working' | 'calendar'; cardOnly?: { days: number; count: 'working' | 'calendar' } };
}

/**
 * The rules, oldest first. Debits up to 31 December 2026 follow the
 * Commercial Banks (Responsible Business Conduct) Directions, 2025; from
 * 1 January 2027, its Third Amendment Directions, 2026 (24 June 2026).
 */
export const RESCUE_RULES: readonly RescueRule[] = [
  {
    from: '2000-01-01',
    source: "RBI's Responsible Business Conduct Directions, 2025",
    window: { days: 3, count: 'working' },
    after:
      'Reported in 4 to 7 working days, you bear at most ₹5,000 to ₹25,000 depending on the account or card. Later than that, your bank\'s own policy decides.',
    decisionDays: 90,
    decisionDaysCrossBorder: null,
    provisionalCredit: { days: 10, count: 'working' },
  },
  {
    from: '2027-01-01',
    source: "RBI's Responsible Business Conduct (Third Amendment) Directions, 2026",
    window: { days: 5, count: 'calendar' },
    after: 'Reported later, how much you bear depends on the case and your bank. The bank must prove you were at fault.',
    decisionDays: 45,
    decisionDaysCrossBorder: 60,
    provisionalCredit: { days: 10, count: 'working', cardOnly: { days: 5, count: 'calendar' } },
  },
];

export function rescueRuleFor(debitDate: DateKey): RescueRule {
  let rule = RESCUE_RULES[0]!;
  for (const r of RESCUE_RULES) if (debitDate >= r.from) rule = r;
  return rule;
}

/**
 * Adds days the way a deadline is counted. Working days count Monday to
 * Saturday: some Saturdays and every holiday are days off, so the date shown
 * is never later than the real one.
 */
export function addCountedDays(from: DateKey, days: number, count: 'working' | 'calendar'): DateKey {
  if (count === 'calendar') return addDays(from, days);
  let day = from;
  let left = days;
  while (left > 0) {
    day = addDays(day, 1);
    if (startOfDate(day).getDay() !== 0) left--;
  }
  return day;
}

export interface RescueClock {
  rule: RescueRule;
  /** Last day to report for zero liability. */
  zeroBy: DateKey;
  /** Days left to it, counting today; 0 is "today is the last day"; negative is past. */
  daysLeft: number;
}

export function rescueClock(debitDate: DateKey, today: DateKey): RescueClock {
  const rule = rescueRuleFor(debitDate);
  const zeroBy = addCountedDays(debitDate, rule.window.days, rule.window.count);
  return { rule, zeroBy, daysLeft: daysBetween(today, zeroBy) };
}

/** The day the bank should have credited the money back for now, from the day it was reported. */
export function provisionalCreditBy(debitDate: DateKey, reportedOn: DateKey, card: boolean): DateKey {
  const { provisionalCredit } = rescueRuleFor(debitDate);
  const rule = card && provisionalCredit.cardOnly ? provisionalCredit.cardOnly : provisionalCredit;
  return addCountedDays(reportedOn, rule.days, rule.count);
}

/** The day the bank must have decided, from the day it was reported. */
export function decisionBy(debitDate: DateKey, reportedOn: DateKey, crossBorder: boolean): DateKey {
  const rule = rescueRuleFor(debitDate);
  return addDays(reportedOn, crossBorder && rule.decisionDaysCrossBorder ? rule.decisionDaysCrossBorder : rule.decisionDays);
}

export interface ComplaintFacts {
  /** "₹4,999.00", formatted in the entry's currency. */
  amount: string;
  /** "28 Dec 2026, 2:14 am", in the phone's time. */
  when: string;
  /** The payee as the bank wrote it, when known. */
  payee: string | null;
  /** UPI or card reference, when the message had one. */
  reference: string | null;
  /** "Card ending 1234" or "Account ending 1234", when known. */
  account: string | null;
  /** The user's name, when set. */
  name: string | null;
}

/** The complaint the user copies into a call, an email or the bank's form. The app sends nothing. */
export function complaintText(f: ComplaintFacts): string {
  const lines = [
    'I did not make or authorise this transaction:',
    `Amount: ${f.amount}`,
    `Date and time: ${f.when}`,
    ...(f.payee ? [`Paid to: ${f.payee}`] : []),
    ...(f.reference ? [`Reference: ${f.reference}`] : []),
    ...(f.account ? [`From: ${f.account}`] : []),
    '',
    "Please block the card or account against further use, and reverse this amount under RBI's rules on customer liability in unauthorised electronic banking transactions. Please send me the complaint number.",
    ...(f.name ? ['', f.name] : []),
  ];
  return lines.join('\n');
}

// ---- "Was this you?" ----

export interface SuspectEntry {
  id: string;
  /** ISO time. */
  at: string;
  date: DateKey;
  /** Minutes after the phone's midnight. */
  minuteOfDay: number;
  /** In the home currency, positive. */
  amount: Paise;
  accountId: string | null;
  accountCurrency: string;
  currency: string;
  /** Normalised payee, or null when unknown. */
  payee: string | null;
}

export type SuspectReason = 'night' | 'burst' | 'new_currency' | 'big_first';

/** Debits from midnight to 5 am look odd for someone who never pays then. */
export const NIGHT_END_MINUTE = 5 * 60;
/** Three or more debits from one account this close, two to new payees, look like someone else. */
export const BURST_MINUTES = 10;
const BURST_COUNT = 3;
const LOOKBACK_DAYS = 90;
const BIG_PERCENTILE = 0.95;
const BIG_MIN_DEBITS = 10;

export interface SuspectMemory {
  /** Payees the user said "Yes, me" for: never asked again. */
  trustedPayees: ReadonlySet<string>;
  /** "Yes, me" answers to a night debit; two stop the night check. */
  nightYes: number;
}

/**
 * Why a new debit is worth a "Was this you?", or [] when it isn't. `history`
 * is the user's other debits (not transfers), any order; only the 90 days
 * before the entry count.
 */
export function suspectReasons(entry: SuspectEntry, history: readonly SuspectEntry[], memory: SuspectMemory): SuspectReason[] {
  if (entry.payee && memory.trustedPayees.has(entry.payee)) return [];
  const since = addDays(entry.date, -LOOKBACK_DAYS);
  const before = history.filter((h) => h.id !== entry.id && h.at < entry.at && h.date >= since);
  const reasons: SuspectReason[] = [];

  if (memory.nightYes < 2 && entry.minuteOfDay < NIGHT_END_MINUTE && before.length >= BIG_MIN_DEBITS && !before.some((h) => h.minuteOfDay < NIGHT_END_MINUTE)) {
    reasons.push('night');
  }

  const known = new Set(before.flatMap((h) => (h.payee ? [h.payee] : [])));
  if (entry.accountId) {
    const startMs = Date.parse(entry.at) - BURST_MINUTES * 60_000;
    const burst = [...before.filter((h) => h.accountId === entry.accountId && Date.parse(h.at) >= startMs), entry];
    const olderPayees = new Set(before.filter((h) => Date.parse(h.at) < startMs).flatMap((h) => (h.payee ? [h.payee] : [])));
    const newOnes = burst.filter((h) => !h.payee || !olderPayees.has(h.payee));
    if (burst.length >= BURST_COUNT && newOnes.length >= 2) reasons.push('burst');
  }

  if (entry.accountId && entry.currency !== entry.accountCurrency) {
    const seen = before.some((h) => h.accountId === entry.accountId && h.currency === entry.currency);
    if (!seen) reasons.push('new_currency');
  }

  if (entry.payee && !known.has(entry.payee) && before.length >= BIG_MIN_DEBITS) {
    const sorted = before.map((h) => h.amount as number).sort((a, b) => a - b);
    const threshold = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * BIG_PERCENTILE))]!;
    if (entry.amount >= threshold) reasons.push('big_first');
  }
  return reasons;
}

const REASON_TEXT: Record<SuspectReason, string> = {
  night: 'You don’t usually pay at this hour.',
  burst: 'Several payments left this account within minutes.',
  new_currency: 'First charge in this currency on this card or account.',
  big_first: 'A large first payment to someone new.',
};

export function suspectReasonText(reasons: readonly SuspectReason[]): string {
  return reasons.map((r) => REASON_TEXT[r]).join(' ');
}
