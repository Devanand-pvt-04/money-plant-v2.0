import { currencyInfo, DEFAULT_CURRENCY, isCurrency, parseMoney, parseRupees, type CurrencyCode, type Paise } from '@money-plant/core';
import type { CardBill, Channel, Direction, IgnoreReason, Instrument } from './types';

/**
 * Field extractors shared by the bank templates and the generic parser. Each
 * one works on the whole message and returns null when it finds nothing.
 */

const AMOUNT = String.raw`([0-9][0-9,]*(?:\.[0-9]{1,2})?)`;
const CURRENCY_AMOUNT = new RegExp(String.raw`(?:\bRs\.?|\bINR|₹)\s*` + AMOUNT, 'gi');
// SBI writes some amounts without a currency: "debited by 450.0".
const BARE_AMOUNT = new RegExp(String.raw`\b(?:debited|credited)\s+(?:by|for|with)\s+` + AMOUNT, 'i');
const BALANCE_BEFORE = /(?:bal(?:ance)?|avbl|avl)[^0-9a-z]{0,4}(?:is|of)?[^0-9a-z]{0,4}$/i;
const LIMIT_BEFORE = /(?:limit|lmt)[^0-9a-z]{0,4}(?:is|of)?[^0-9a-z]{0,4}$/i;
const NOT_TXN_AMOUNT_BEFORE = /(?:due|min(?:imum)?|outstanding|limit of|up ?to|upto)[^0-9a-z]{0,6}(?:amount)?[^0-9a-z]{0,4}(?:is|of)?[^0-9a-z]{0,4}$/i;

export interface Amounts {
  amount: Paise | null;
  balance: Paise | null;
  availableLimit: Paise | null;
  /**
   * CAP-10: a transaction amount in another currency, "USD 25.00 spent", in
   * that currency's minor units. Only used when no rupee amount was found.
   */
  foreign: { amount: number; currency: CurrencyCode } | null;
}

// "USD 25.00", "EUR25", "AED 1,250.50", "KWD 3.250", and the common symbols.
const FOREIGN_AMOUNT = /(?:\b([A-Z]{3})\s*|(US\$|\$|€|£|¥))([0-9][0-9.,]*[0-9]|[0-9])/g;
const TRAILING_FOREIGN = /\b([0-9][0-9.,]*[0-9]|[0-9])\s?([A-Z]{3})\b/g;
const SYMBOLS: Record<string, CurrencyCode> = { US$: 'USD', $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };

/**
 * "1.234,56" (European style) as "1234.56"; "1,234.56" and "1234" stay as
 * they are. "3.250" stays a decimal in a currency with 3 decimals (KWD).
 */
export function plainNumber(text: string, currency: CurrencyCode): string {
  if (currencyInfo(currency).decimals === 3 && /^\d+\.\d{3}$/.test(text)) return text;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,3})?$/.test(text) || /^\d+,\d{1,2}$/.test(text)) return text.replace(/\./g, '').replace(',', '.');
  return text;
}

/** The first foreign-currency amount that isn't a balance, limit or due amount. */
function extractForeign(text: string): Amounts['foreign'] {
  for (const match of text.matchAll(FOREIGN_AMOUNT)) {
    const currency = match[1] ?? SYMBOLS[match[2]!];
    if (!currency || currency === DEFAULT_CURRENCY || !isCurrency(currency)) continue;
    const before = text.slice(Math.max(0, match.index - 30), match.index);
    if (LIMIT_BEFORE.test(before) || BALANCE_BEFORE.test(before) || NOT_TXN_AMOUNT_BEFORE.test(before)) continue;
    const amount = parseMoney(plainNumber(match[3]!, currency), currency);
    if (amount !== null && amount > 0) return { amount, currency };
  }
  // The code after the number, as many banks abroad write it: "12,50 EUR".
  for (const match of text.matchAll(TRAILING_FOREIGN)) {
    const currency = match[2]!;
    if (currency === DEFAULT_CURRENCY || !isCurrency(currency)) continue;
    const before = text.slice(Math.max(0, match.index - 30), match.index);
    if (LIMIT_BEFORE.test(before) || BALANCE_BEFORE.test(before) || NOT_TXN_AMOUNT_BEFORE.test(before)) continue;
    const amount = parseMoney(plainNumber(match[1]!, currency), currency);
    if (amount !== null && amount > 0) return { amount, currency };
  }
  return null;
}

/** Splits the amounts in a message into the transaction amount, balance and available limit. */
export function extractAmounts(text: string): Amounts {
  const result: Amounts = { amount: null, balance: null, availableLimit: null, foreign: null };
  for (const match of text.matchAll(CURRENCY_AMOUNT)) {
    const value = parseRupees(match[1]!);
    if (value === null) continue;
    const before = text.slice(Math.max(0, match.index - 30), match.index);
    if (LIMIT_BEFORE.test(before)) result.availableLimit ??= value;
    else if (BALANCE_BEFORE.test(before)) result.balance ??= value;
    else if (!NOT_TXN_AMOUNT_BEFORE.test(before)) result.amount ??= value;
  }
  if (result.amount === null) result.foreign = extractForeign(text);
  if (result.amount === null && result.foreign === null) {
    const bare = BARE_AMOUNT.exec(text);
    if (bare) result.amount = parseRupees(bare[1]!);
  }
  return result;
}

export function amountOrNull(text: string | undefined): Paise | null {
  return text === undefined ? null : parseRupees(text);
}

const DEBIT_WORDS = /\b(?:debited|debit of|spent|sent|withdrawn|withdrawal of|paid|purchase|deducted|used for|txn of|transaction of)\b/i;
const CREDIT_WORDS = /\b(?:credited|received|deposited|refund(?:ed)?|reversed|reversal of|added to)\b/i;

const REFUND_WORDS = /\b(?:refund(?:ed)?|reversed|reversal|chargeback)\b/i;

const FEE_WORDS =
  /\b(?:sms (?:alert )?(?:charges?|chgs?|fee)|alert charges?|annual (?:fee|maintenance|charges?)|amc|late (?:payment )?(?:fee|charges?)|penalty|penal charges?|non[- ]?maintenance|min(?:imum)?\.? (?:avg\.? |average )?bal(?:ance)?\.? (?:charges?|chgs?|penalty|not maintained)|average balance (?:charges?|not maintained)|gst on|mark-?up (?:fee|charges?)|cross currency (?:fee|charges?|markup)|service charges?|card (?:issuance |replacement )?fee|finance charges?|interest charged|chgs|chrgs)\b/i;

/** HOME-5: whether a debit message says the money went on a bank fee or charge. */
export function isFeeText(text: string, direction: Direction): boolean {
  return direction === 'debit' && FEE_WORDS.test(text);
}

/** LED-5: whether a credit message says the money is a refund or a reversal of an earlier payment. */
export function isRefund(text: string, direction: Direction): boolean {
  return direction === 'credit' && REFUND_WORDS.test(text);
}

/** Debit or credit, whichever keyword comes first. "Acct debited; SWIGGY credited" is a debit. */
export function extractDirection(text: string): Direction | null {
  const debit = DEBIT_WORDS.exec(text);
  const credit = CREDIT_WORDS.exec(text);
  if (debit && credit) return debit.index <= credit.index ? 'debit' : 'credit';
  if (debit) return 'debit';
  if (credit) return 'credit';
  return null;
}

export function extractInstrument(text: string, amounts: Amounts): Instrument {
  // "A/c XX123 debited ... towards Credit Card XX7002": the account pays the card bill.
  if (paysCardFromAccount(text)) return 'account';
  if (/credit\s*card/i.test(text)) return 'credit_card';
  if (/debit\s*card/i.test(text)) return 'debit_card';
  if (/\bcard\b/i.test(text)) {
    if (amounts.availableLimit !== null) return 'credit_card';
    if (amounts.balance !== null) return 'debit_card';
    return 'card';
  }
  return 'account';
}

const CARD_DIGITS = /\bcard\s*(?:no\.?\s*)?(?:ending\s*(?:with|in)?\s*|number\s*)?[:\-]?\s*[xX*•.]*\s*(\d{4})\b/i;
const ACCOUNT_DIGITS = /\b(?:a\/c|a\/c\.|ac|acct|account)\s*(?:no\.?|number)?\s*[:\-]?\s*[xX*•.]*\s*(\d{3,})\b/i;
const BANK_DIGITS = /\bbank\s+(?:a\/c\s*)?[xX*]+(\d{3,4})\b/i;

/** Last 3 or 4 digits of the user's account or card. The first one in the message is the user's. */
export function extractAccountLast(text: string, instrument: Instrument): string | null {
  const patterns = instrument === 'account' ? [ACCOUNT_DIGITS, BANK_DIGITS, CARD_DIGITS] : [CARD_DIGITS, ACCOUNT_DIGITS, BANK_DIGITS];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return lastDigits(match[1]!);
  }
  return null;
}

export function lastDigits(digits: string): string {
  return digits.length > 4 ? digits.slice(-4) : digits;
}

/**
 * A payment from a bank account to a credit card bill, as banks word it in
 * SMS and statement remarks: "CC BillPay-7002", "towards your Credit Card
 * XX7002", "BILLPAY HDFC CARD", "PAVC/…". Works for any bank; the matcher
 * turns it into a transfer to the user's card with those digits.
 */
const CARD_BILL = /\b(?:CC\s*[-_]?\s*(?:bill\s*pay(?:ment)?|billpay|bill|payment|pymt|pmt|paymt|pay)|credit\s*card|bill\s*pay\w*\s+(?:[a-z]+\s+){0,2}card|card\s*(?:bill|dues)|PAVC)\b/i;
// The card's digits follow a word naming it: "CC BillPay-7002", "Credit Card XX7002", "card ending 7002".
const CARD_BILL_DIGITS = /\b(?:card|CC\s*[-_]?\s*bill\s*pay|CC)\b[^\d]{0,24}?[xX*•]*(\d{4})(?![\d.,]\d)/gi;

function paysCardFromAccount(text: string): boolean {
  return CARD_BILL.test(text) && /\b(?:debited|deducted)\b/i.test(text) && (ACCOUNT_DIGITS.test(text) || BANK_DIGITS.test(text));
}

/** Whether a debit from a bank account pays a credit card bill, and which card. */
export function extractCardBill(text: string, direction: Direction, instrument: Instrument): CardBill | null {
  if (direction !== 'debit' || instrument === 'credit_card') return null;
  const match = CARD_BILL.exec(text);
  if (!match) return null;
  const digits = [...text.slice(match.index).matchAll(CARD_BILL_DIGITS)][0];
  return { last4: digits ? digits[1]! : null };
}

const UPI_REF = /\bUPI\s*(?:Ref(?:\.|erence)?\s*)?(?:No\.?|#|ID)?\s*[:\-]?\s*(\d{12})\b/i;
const OTHER_REF = /\b(?:Ref(?:erence)?|RRN|UTR|IMPS Ref|NEFT Ref|Txn\s*(?:ID|No)|Transaction\s*(?:ID|No))\.?\s*(?:No\.?|Number|#|ID)?\s*[:\-]?\s*([A-Z0-9]{8,22})\b/i;

export function extractReference(text: string): string | null {
  const match = UPI_REF.exec(text) ?? OTHER_REF.exec(text);
  return match ? match[1]!.toUpperCase() : null;
}

const VPA = /\b([a-zA-Z0-9][a-zA-Z0-9.\-_]{1,255}@[a-zA-Z]{2,64})(?![\w@]|\.[a-zA-Z])/;

export function extractVpa(text: string): string | null {
  const match = VPA.exec(text);
  return match ? match[1]!.toLowerCase() : null;
}

const STOP_WORDS = String.raw`\s*\(|\s+on\b|\s+On\b|\s+for\b|\.\s|\.$|\s*\n|\s+UPI\b|\s+thru\b|\s+Ref|\s+Avl|\s+Bal\b|\s+IMPS\b|\s+NEFT\b|,|;|$`;
const STOP = `(?=${STOP_WORDS})`;
const COUNTERPARTY_PATTERNS: readonly RegExp[] = [
  /\bto\s+VPA\s+([\w.\-]+@[a-z]+)/i,
  /\btrf\s+to\s+([^\n]+?)(?=\s+Ref|\s+on\b|\.|$)/i,
  /\btransfer\s+from\s+([^\n]+?)(?=\s+Ref|\s+on\b|\.|$)/i,
  /;\s*([^;\n]+?)\s+credited\b/i,
  // "debited ... at 09:41:04 for payment to CITY CANTEEN from UPI App": the payee follows "payment to".
  new RegExp(String.raw`\bfor\s+payment\s+to\s+([^\n]+?)` + `(?=\\s+from\\b|${STOP_WORDS})`, 'i'),
  // "at 09:41:04" is the time of the payment, not a merchant.
  new RegExp(String.raw`\bat\s+(?!\d{1,2}[:.]\d{2}\b)([^\n]+?)` + STOP, 'gi'),
  // "debited ... towards Autopay for ACME FINANCE, UPI Mandate": the payee follows the autopay word.
  new RegExp(String.raw`\btowards\s+(?:UPI\s+)?auto[- ]?pay\s+for\s+([^\n]+?)` + STOP, 'i'),
  // "debited ... towards NETFLIX for e-mandate": the payee of an autopay or bill payment.
  new RegExp(String.raw`\btowards\s+([^\n]+?)` + STOP, 'i'),
  new RegExp(String.raw`\bfrom\s+([^\n]+?)` + STOP, 'gi'),
  new RegExp(String.raw`\bto\s+([^\n]+?)` + STOP, 'gi'),
  /\bInfo:?\s*([^\n]+?)(?=\.\s|\.$|\s+Avl|$)/i,
];

/** Merchant or person on the other side of the payment, as printed in the message. */
export function extractCounterparty(text: string): string | null {
  for (const pattern of COUNTERPARTY_PATTERNS) {
    const matches = pattern.global ? [...text.matchAll(pattern)] : [pattern.exec(text)];
    for (const match of matches) {
      if (!match) continue;
      const cleaned = cleanCounterparty(match[1]!);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

/** Trims a captured counterparty and rejects captures that are really the user's own account. */
export function cleanCounterparty(raw: string): string | null {
  const value = raw
    .replace(/\s+/g, ' ')
    // "at CARREFOUR was successful", "at LIDL has been approved": the status isn't part of the name.
    .replace(/\s+(?:was|is|has been)\s+(?:successful|approved|completed|processed)\b.*$/i, '')
    .replace(/^[\s:\-]+|[\s.,:;\-]+$/g, '');
  if (value.length < 2) return null;
  if (/^(?:your\s+)?(?:hdfc|icici|sbi|hsbc)?\s*(?:bank\s+)?(?:savings\s+|current\s+|salary\s+)?(?:a\/c|ac\b|acct|account|card|credit card|debit card)/i.test(value)) return null;
  // "ICICI Bank Savings Account XX123": a masked number after an account word is the user's own account.
  if (/\b(?:a\/c|acct|account|card)\s*(?:no\.?\s*)?[xX*]+\d{3,4}\b/i.test(value)) return null;
  // "on 23-Dec-26 at 09:41:04": a time or a date is never the payee.
  if (/^\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:am|pm|hrs?|IST))?$|^\d{1,4}[\-\/][\w]{1,3}[\-\/]\d{2,4}$/i.test(value)) return null;
  if (/^(?:a\/c|account) linked to|^mobile|^your\b|^\d+$|^date\b/i.test(value)) return null;
  return value.slice(0, 60);
}

export function extractChannel(text: string, instrument: Instrument): Channel {
  if (/\bUPI\b|VPA/i.test(text)) return 'upi';
  if (/\bNEFT\b/i.test(text)) return 'neft';
  if (/\bIMPS\b/i.test(text)) return 'imps';
  if (/\bRTGS\b/i.test(text)) return 'rtgs';
  if (/\bATM\b|cash withdrawal/i.test(text)) return 'atm';
  if (instrument !== 'account') return 'card';
  return 'other';
}

const MANDATE_CHANGE = /\b(?:e-?)?mandate\b(?:[^.]|\.\d){0,120}?\b(?:created|registered|set ?up|activated|approved|revoked|cancell?ed|paused|resumed|modified|updated)\b|\bauto ?pay\b(?:[^.]|\.\d){0,120}?\b(?:created|registered|set ?up|activated|revoked|cancell?ed|paused|resumed|modified)\b/i;
const MONEY_MOVED = /\b(?:debited|credited|deducted|spent|withdrawn|has been paid|was paid)\b/i;

/** Messages from bank senders that are not completed transactions. */
export function ignoreReason(text: string): IgnoreReason | null {
  if (/\bOTP\b|one[- ]time password|verification code|\bCVV\b/i.test(text)) return 'otp';
  if (/\b(?:declined|failed|unsuccessful|could not be (?:processed|completed)|was not (?:processed|completed)|insufficient)\b/i.test(text)) return 'failed_payment';
  if (/\b(?:has requested|requested money|collect request|request(?:ed)? (?:of|for) (?:Rs|INR|₹))/i.test(text)) return 'request';
  if (/\b(?:will be|shall be|is scheduled to be|to be) (?:auto-?)?(?:debited|deducted|charged)\b|\bpre-?debit\b|\b(?:is|are) due\b|\bdue (?:date|on|by)\b|\bminimum (?:amount )?due\b|\btotal (?:amount )?due\b|\bstatement (?:for|of|is)\b|\bupcoming\b/i.test(text)) return 'reminder';
  // Setting up, changing or cancelling an autopay mandate moves no money; the debits come as their own messages.
  if (MANDATE_CHANGE.test(text) && !MONEY_MOVED.test(text)) return 'reminder';
  if (/\b(?:pre-?approved|offer|eligible|apply now|click here to (?:apply|avail)|loan (?:of|up ?to)|lowest (?:emi|rate)|win |congratulations|reward points? (?:worth|expir))/i.test(text)) return 'promotion';
  return null;
}
