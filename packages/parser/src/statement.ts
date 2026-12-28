import { paise, type Paise } from '@money-plant/core';
import { cleanCounterparty, extractCardBill, isRefund } from './extract';
import type { BankId, CardBill, Channel, Direction } from './types';

/** A row as the statement reader returns it: the remarks lines and decimal-string amounts. */
export interface StatementRowInput {
  date: string;
  lines: string[];
  debit: string | null;
  credit: string | null;
  balance: string | null;
}

/** The fields a statement row yields (CAP-5). The remarks themselves stay on the phone. */
export interface ParsedStatementRow {
  bank: BankId | null;
  /** "2026-10-01". */
  date: string;
  direction: Direction;
  amount: Paise;
  counterparty: string | null;
  /** Statements mask UPI IDs (XXab12@okicici), so this is only set when one is printed in full. */
  vpa: string | null;
  /** UPI RRN or IMPS/NEFT reference; the same number as on the SMS, so the two merge. */
  reference: string | null;
  balance: Paise | null;
  channel: Channel;
  /** The row pays a credit card bill, "BIL/INFT/…/CC BillPay-7002/Self" (decision 0023). Missing means no. */
  cardBill?: CardBill;
  /** A credit the remarks call a refund or reversal (LED-5, decision 0063). Missing means no. */
  refund?: boolean;
}

const toPaise = (text: string | null): Paise | null => {
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec((text ?? '').replace(/,/g, ''));
  if (!match) return null;
  const value = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  return paise(match[1] ? -value : value);
};

const CHANNELS: Record<string, Channel> = { UPI: 'upi', IMPS: 'imps', MMT: 'imps', NEFT: 'neft', RTGS: 'rtgs', ATM: 'atm', NFS: 'atm', VPS: 'card', IPS: 'card', POS: 'card' };

/**
 * Rows whose remarks are stacked one item per line with no slashes, as HSBC
 * prints them: `UPI20261116000123456` (UPI, the date and a serial), then the
 * 12-digit UPI reference, then the payee; or `TRANSFER FROM`, an account
 * number, then the sender. The payee is the first line with letters after the
 * first line of digits.
 */
const STACKED_CODE = /^[\d][\d\- ]{5,}$/;
const isStacked = (lines: string[]): boolean =>
  lines.length >= 2 && !lines[0]!.includes('/') && !lines[1]!.includes('/') && (/^UPI\s*\d{8}/i.test(lines[0]!) || STACKED_CODE.test(lines[1]!));

function parseStacked(lines: string[]): { channel: Channel; counterparty: string | null; reference: string | null } {
  const kind = /^(UPI|NEFT|IMPS|RTGS|ATM|POS)/i.exec(lines[0] ?? '')?.[1]?.toUpperCase() ?? '';
  const named = (line: string) => /[A-Za-z]{2,}/.test(line) && !/^UPI\s*\d/i.test(line);
  const code = lines.findIndex((line) => STACKED_CODE.test(line));
  const payee = (code >= 0 ? lines.slice(code + 1).find(named) : undefined) ?? lines.find(named) ?? '';
  return {
    channel: CHANNELS[kind] ?? 'other',
    counterparty: cleanCounterparty(payee),
    reference: lines.find((line) => /^\d{12}$/.test(line)) ?? null,
  };
}

/**
 * Reads one statement row (CAP-5). ICICI prints the payee on the first line
 * and remarks like `UPI/ANNA IDLI/XX123a@pty/UPI/YES BANK/600000000099/ICI…`
 * after it, wrapped mid-word, so the wrapped lines are joined without spaces.
 * Statements without that payee line (PNB ONE) start straight with the remarks,
 * like `UPI/DR/600000000098/TEA STALL/YESB/q000000001@ybl/S`. Stacked remarks
 * without slashes (HSBC) are read by `parseStacked`.
 * Null when the row moves no money.
 */
export function parseStatementRow(bank: BankId | null, row: StatementRowInput): ParsedStatementRow | null {
  const debit = toPaise(row.debit);
  const credit = toPaise(row.credit);
  const amount = debit && debit > 0 ? debit : credit && credit > 0 ? credit : null;
  if (amount === null || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  const direction: Direction = debit && debit > 0 ? 'debit' : 'credit';
  if (isStacked(row.lines)) {
    const cardBill = extractCardBill(row.lines.join(' '), direction, 'account');
    // A UPI ID printed here is often the holder's own, so none is taken.
    const refund = isRefund(row.lines.join(' '), direction);
    return { bank, date: row.date, direction, amount, vpa: null, balance: toPaise(row.balance), ...parseStacked(row.lines), ...(cardBill ? { cardBill } : {}), ...(refund ? { refund } : {}) };
  }
  // A first line like "UPI/DR/…" is already remarks, not a payee line.
  const hasTitle = row.lines.length > 1 && !/^[A-Z]{2,5}\//i.test(row.lines[0] ?? '');
  const [title = '', ...rest] = hasTitle ? row.lines : ['', ...row.lines];
  const remarks = rest.join('');
  const parts = remarks.split('/').map((part) => part.trim());
  const kind = (parts[0] ?? '').toUpperCase();
  const channel = CHANNELS[kind] ?? (kind === 'CMS' && parts[1]?.toUpperCase() === 'UPI' ? 'upi' : 'other');
  // UPI/<payee>/<vpa>/..., UPI/DR/<ref>/<payee>/<bank>/<vpa>/..., CMS/UPI/<payee>/..., ACH/<payee>/<ref>, MMT/IMPS/<ref>/<note>/<payee>/...
  const signed = kind === 'UPI' && /^(DR|CR)$/i.test(parts[1] ?? '');
  const payee = signed ? parts[3] : kind === 'UPI' ? parts[1] : kind === 'CMS' ? parts[2] : kind === 'ACH' ? parts[1] : undefined;
  const vpa = parts.find((part) => /^[\w.\-]+@[\w.\-]+$/.test(part) && !/^X/i.test(part)) ?? null;
  const reference = parts.find((part) => /^\d{12}$/.test(part)) ?? parts.find((part) => /^[A-Z0-9]{10,22}$/.test(part) && /\d/.test(part) && part !== 'BANK') ?? null;
  // The first line is the payee cut to 10 letters, or a label like "Credit trxn"; the remarks have it in full.
  const counterparty = cleanCounterparty(payee || title || remarks);
  // Remarks wrap mid-word, so the joined remarks come first; the spaced lines catch a phrase split between title and remarks.
  const cardBill = extractCardBill(remarks, direction, 'account') ?? extractCardBill(row.lines.join(' '), direction, 'account');
  const refund = isRefund(row.lines.join(' '), direction);
  return {
    bank,
    date: row.date,
    direction,
    amount,
    counterparty,
    vpa: vpa ? vpa.toLowerCase() : null,
    reference,
    balance: toPaise(row.balance),
    channel,
    ...(cardBill ? { cardBill } : {}),
    ...(refund ? { refund } : {}),
  };
}
