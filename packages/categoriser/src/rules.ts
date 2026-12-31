import type { Paise } from '@money-plant/core';
import { normaliseMerchant } from './dictionary';

export type Direction = 'debit' | 'credit';
export type PayeeKind = 'person' | 'business';

/**
 * Why an entry has its category (CAT-6). `user` means the user picked it;
 * `refund` means it took the category of the payment it refunds (LED-5);
 * `recurring` means it took the category of the recurring payment it paid
 * (decision 0057), whose id is then in categoryRuleId.
 */
export const CATEGORY_REASONS = ['rule', 'pattern', 'dictionary', 'ai', 'user', 'refund', 'recurring'] as const;
export type CategoryReason = (typeof CATEGORY_REASONS)[number];

/**
 * A user rule (CAT-3): "always put this merchant, UPI ID or keyword in this
 * category". At least one of merchant, vpa or keyword is set.
 */
export interface RuleMatch {
  kind: 'rule';
  /**
   * Normalised merchant name (see normaliseMerchant). Matches that name, the
   * same name written with or without spaces, and, for businesses, longer
   * names that start with it as whole words ("irctc" matches "irctc ticketing").
   */
  merchant?: string;
  /** Full UPI ID, lowercase. */
  vpa?: string;
  /** Normalised text the merchant label must contain. */
  keyword?: string;
  minAmount?: Paise;
  maxAmount?: Paise;
  direction?: Direction;
  /**
   * Decision 0063: whether the rule was made for a business or a person, as
   * the entry it was made from was read. A business name may go on after the
   * rule's words; a person's must match whole. Older rules without it go by
   * how each entry is read.
   */
  payeeKind?: PayeeKind;
}

/** A learned pattern (CAT-8): time of day, weekdays, amount band, account and payee kind. */
export interface PatternMatch {
  kind: 'pattern';
  direction: Direction;
  minAmount: Paise;
  maxAmount: Paise;
  /** Local minutes after midnight, inclusive start and exclusive end. */
  startMinute: number;
  endMinute: number;
  /** 0 is Sunday. */
  weekdays: number[];
  accountId: string | null;
  payeeKind: PayeeKind | null;
}

export type RuleStatus = 'active' | 'paused' | 'proposed' | 'declined';

export interface Rule {
  id: string;
  match: RuleMatch | PatternMatch;
  categoryId: string;
  status: RuleStatus;
  /** Matches are confirmed directly instead of waiting in review. */
  autoConfirm: boolean;
  hits: number;
  misses: number;
  /** CAT-7: a note added to entries this rule or pattern categorises, when they have none. */
  note?: string | null;
}

/** What the categoriser knows about an entry. Amount is always positive. */
export interface CategoriseInput {
  direction: Direction;
  amount: Paise;
  counterparty: string | null;
  vpa: string | null;
  accountId: string;
  /** Local time features of the entry, see localTime. */
  minuteOfDay: number;
  weekday: number;
  payeeKind: PayeeKind;
}

/** Minutes after midnight and weekday of an instant, for a time zone offset in minutes (IST is 330). */
export function localTime(iso: string, offsetMinutes: number): { minuteOfDay: number; weekday: number } {
  const shifted = new Date(Date.parse(iso) + offsetMinutes * 60_000);
  return { minuteOfDay: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(), weekday: shifted.getUTCDay() };
}

function inAmount(amount: number, min: number | undefined, max: number | undefined): boolean {
  return (min === undefined || amount >= min) && (max === undefined || amount <= max);
}

export interface RuleMatchOptions {
  /**
   * Also take a payee name that is a cut-off start of the rule's name, or
   * the other way round (see cutNameMatches). Banks cut long names in SMS
   * ("ABHINANDAN KADA" for "Abhinandan Kadak"). Callers try strict matches
   * first and only take a cut match when it points to one category.
   */
  cut?: boolean;
}

export function ruleMatches(match: RuleMatch, input: CategoriseInput, options: RuleMatchOptions = {}): boolean {
  if (match.direction && match.direction !== input.direction) return false;
  if (!inAmount(input.amount, match.minAmount, match.maxAmount)) return false;
  if (!match.merchant && !match.vpa && !match.keyword) return false;
  const label = input.counterparty ? normaliseMerchant(input.counterparty) : null;
  if (match.vpa && input.vpa?.toLowerCase() !== match.vpa) return false;
  if (
    match.merchant &&
    !merchantMatches(match.merchant, label, match.payeeKind ?? input.payeeKind) &&
    !(options.cut && cutNameMatches(match.merchant, label))
  ) {
    return false;
  }
  if (match.keyword && !label?.includes(match.keyword)) return false;
  return true;
}

const squash = (text: string) => text.replace(/ /g, '');

/**
 * People are compared by the whole name, so a rule for "ravi" never files
 * "Ravi Kumar". A business often sends a longer name than the one the rule was
 * made from ("IRCTC" then "IRCTC Ticketing"), so a business name may go on
 * after the rule's words. Spelling is never guessed.
 */
function merchantMatches(merchant: string, label: string | null, payeeKind: PayeeKind): boolean {
  if (!label) return false;
  if (label === merchant || squash(label) === squash(merchant)) return true;
  return payeeKind === 'business' && label.startsWith(`${merchant} `);
}

/** The shorter name must keep at least this many letters and digits to count as a cut-off name. */
export const MIN_CUT_NAME = 12;

/**
 * Whether one name is the other cut short, as banks do to long payee names in
 * SMS ("abhinandan kada" and "abhinandan kadak"). Works for people and
 * businesses alike, since a cut says nothing about who was paid. The shorter
 * name must keep at least MIN_CUT_NAME letters, so "ravi" or "ravi kumar"
 * never stand for a longer name. Spaces are ignored; spelling is never guessed.
 */
export function cutNameMatches(merchant: string, label: string | null): boolean {
  if (!label) return false;
  const a = squash(merchant);
  const b = squash(label);
  if (a === b) return false;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return shorter.length >= MIN_CUT_NAME && longer.startsWith(shorter);
}

export function patternMatches(match: PatternMatch, input: CategoriseInput): boolean {
  return (
    match.direction === input.direction &&
    inAmount(input.amount, match.minAmount, match.maxAmount) &&
    input.minuteOfDay >= match.startMinute &&
    input.minuteOfDay < match.endMinute &&
    match.weekdays.includes(input.weekday) &&
    (match.accountId === null || match.accountId === input.accountId) &&
    (match.payeeKind === null || match.payeeKind === input.payeeKind)
  );
}

/**
 * More specific rules win: a UPI ID beats a merchant name, which beats a
 * keyword; an amount range adds to it. Callers break ties by the longer
 * merchant name (see compareRules).
 */
export function ruleSpecificity(match: RuleMatch): number {
  return (
    (match.vpa ? 8 : 0) +
    (match.merchant ? 4 : 0) +
    (match.keyword ? 2 : 0) +
    (match.minAmount !== undefined || match.maxAmount !== undefined ? 1 : 0)
  );
}

/** Sort order for rules: most specific first, then the longer merchant name ("irctc ticketing" before "irctc"). */
export function compareRules(a: RuleMatch, b: RuleMatch): number {
  return ruleSpecificity(b) - ruleSpecificity(a) || (b.merchant?.length ?? 0) - (a.merchant?.length ?? 0);
}
