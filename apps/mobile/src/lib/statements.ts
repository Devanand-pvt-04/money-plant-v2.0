import * as Crypto from 'expo-crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { addDays, atTimeOf, currencyInfo, isCurrency, paise, startOfDate, type Paise } from '@money-plant/core';
import { balanceAnchors } from '@money-plant/db-schema';
import { digitsMatch, ingestStatementRow, institutionBank, rebaseOpening, type IngestResult } from '@money-plant/matcher';
import { BANKS, parseStatementRow, type BankId, type ParsedStatementRow, type StatementRowInput } from '@money-plant/parser';
import { categoriseWithAi } from './ai-categorise';
import { personCheck, selfCheck } from './identity';
import { pipelineCategoriser } from './categories';
import { getDb } from './db';
import { notifyLedgerChange } from './events';
import { listAccountBalances, type AccountBalance } from './ledger';
import { SqliteLedgerStore } from './ledger-store';
import { PdfError, sendPdf, type PdfFile } from './pdf-service';
import { syncNow } from './sync';

/** What the statement reader returns: rows only, never the holder's name, address or full account number. */
export interface StatementData {
  bank: BankId | null;
  account_last4: string | null;
  rows: StatementRowInput[];
  warnings: string[];
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Keeps only well-formed rows from the server's answer. */
function cleanRow(value: unknown): StatementRowInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const date = text(row.date);
  if (!date || !Array.isArray(row.lines)) return null;
  return { date, lines: row.lines.filter((line): line is string => typeof line === 'string'), debit: text(row.debit), credit: text(row.credit), balance: text(row.balance) };
}

/** CAP-5: reads a bank or card statement PDF through the parse-statement edge function. */
export async function readStatement(file: PdfFile, password: string): Promise<StatementData> {
  const data = await sendPdf<Record<string, unknown>>('parse-statement', file, password);
  if (!Array.isArray(data.rows)) throw new PdfError('not_a_statement');
  const bank = BANKS.find((b) => b === data.bank) ?? null;
  const last4 = text(data.account_last4);
  return {
    bank,
    account_last4: last4 && /^\w{4}$/.test(last4) ? last4 : null,
    rows: data.rows.map(cleanRow).filter((row): row is StatementRowInput => row !== null),
    warnings: Array.isArray(data.warnings) ? data.warnings.filter((w): w is string => typeof w === 'string') : [],
  };
}

/**
 * Accounts a statement can go into: banks and credit cards whose currency has
 * two decimals, since the reader reads amounts like 1,250.50.
 */
export function statementTargets(balances: readonly AccountBalance[]): AccountBalance[] {
  return balances.filter((b) => (b.account.type === 'bank' || b.account.type === 'credit_card') && isCurrency(b.account.currency) && currencyInfo(b.account.currency).decimals === 2);
}

export interface StatementPreview {
  rows: ParsedStatementRow[];
  from: string | null;
  to: string | null;
  /** In minor units of the account the statement goes into. */
  debits: Paise;
  credits: Paise;
  /** Accounts the statement can go into. */
  targets: AccountBalance[];
  /** The account the statement is most likely for, by bank and last digits. */
  suggested: AccountBalance | null;
}

export async function previewStatement(data: StatementData): Promise<StatementPreview> {
  const rows = data.rows.map((row) => parseStatementRow(data.bank, row)).filter((row): row is ParsedStatementRow => row !== null);
  const dates = rows.map((r) => r.date).sort();
  const targets = statementTargets(await listAccountBalances());
  const ofBank = targets.filter((b) => data.bank === null || institutionBank(b.account.institution) === data.bank);
  const last4 = data.account_last4;
  const suggested =
    (last4 ? ofBank.find((b) => b.account.last4 !== null && digitsMatch(b.account.last4, last4)) : undefined) ??
    (ofBank.length === 1 ? ofBank[0] : undefined) ??
    null;
  return {
    rows,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    debits: paise(rows.filter((r) => r.direction === 'debit').reduce((s, r) => s + r.amount, 0)),
    credits: paise(rows.filter((r) => r.direction === 'credit').reduce((s, r) => s + r.amount, 0)),
    targets,
    suggested,
  };
}

export interface StatementImportResult {
  /** Rows that matched an entry the SMS already made. */
  matched: number;
  /** Rows that were the other side of a transfer. */
  transfers: number;
  /** Payments the SMS missed, now added. */
  added: number;
  /** Rows already imported from this statement before. */
  skipped: number;
  /** Whether the closing balance now checks the account's balance. */
  anchored: boolean;
}

/**
 * CAP-5: imports a statement's rows into one account. Each row runs through
 * the capture pipeline as a `statement` source: rows the SMS already recorded
 * are attached to those entries; the rest become entries, categorised like
 * SMS ones. Importing the same statement twice changes nothing.
 *
 * For a bank account the closing balance becomes a balance anchor, so
 * reconciliation (LED-7) can check the ledger against it. A card's balance
 * comes from its bill instead (decision 0024, lib/cards.ts): a card
 * statement's running balance isn't read as what the card owes.
 */
export async function importStatement(rows: readonly ParsedStatementRow[], accountId: string): Promise<StatementImportResult> {
  const store = await SqliteLedgerStore.open();
  const account = (await store.listAccounts()).find((a) => a.id === accountId);
  if (!account) throw new Error('That account is no longer on this phone.');
  const ctx = { store, newId: () => Crypto.randomUUID(), categorise: await pipelineCategoriser(), isSelf: await selfCheck(), isPerson: await personCheck() };
  const claimed = new Set<string>();
  const seen = new Map<string, number>();
  const result: StatementImportResult = { matched: 0, transfers: 0, added: 0, skipped: 0, anchored: false };
  let closing: { sourceId: string; balance: Paise; date: string } | null = null;
  const startedAt = Date.now();

  for (const row of rows) {
    // Two identical rows on one day are two payments; the count keeps their fingerprints apart.
    const key = [accountId, row.date, row.direction, row.amount, row.reference ?? row.counterparty ?? ''].join('|');
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `statement|${key}|${n}`);
    const day = startOfDate(row.date);
    // Statements print no times: the row keeps its date and takes the import's time of day, never later than the import.
    const at = atTimeOf(row.date, new Date(startedAt), new Date(startedAt));
    const sourceId = Crypto.randomUUID();
    const outcome: IngestResult = await ingestStatementRow(
      ctx,
      { parsed: row, accountId, occurredAt: at.toISOString(), dayStart: day.toISOString(), fingerprint, sourceId },
      claimed,
    );
    if (outcome.outcome === 'duplicate_source') result.skipped++;
    else if (outcome.outcome === 'attached') result.matched++;
    else if (outcome.outcome === 'transfer') result.transfers++;
    else result.added++;
    // Only the statement's last row: its balance is the day's closing balance. On a re-import it already has its anchor.
    closing = outcome.outcome !== 'duplicate_source' && row.balance !== null ? { sourceId, balance: row.balance, date: row.date } : null;
  }

  if (closing && account.type === 'bank') {
    // The balance at the end of the statement's last day, after every payment that day.
    // For a statement that ends today, that is now: SMS later today come after it.
    const observedAt = new Date(Math.min(startOfDate(addDays(closing.date, 1)).getTime() - 1000, startedAt)).toISOString();
    // A statement for the same days imported before read this moment with fewer rows; the new reading replaces it.
    const db = await getDb();
    db.update(balanceAnchors)
      .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${balanceAnchors.rev} + 1` })
      .where(and(eq(balanceAnchors.accountId, accountId), eq(balanceAnchors.observedAt, observedAt), isNull(balanceAnchors.deletedAt)))
      .run();
    await store.addAnchor({ id: Crypto.randomUUID(), accountId, balance: closing.balance, observedAt, sourceId: closing.sourceId });
    const ref = await store.getBalanceRef(accountId);
    // Like SMS anchors: the earliest one the bank reported is the reference.
    if (!ref || (ref.kind === 'anchor' && observedAt < ref.at)) await store.setBalanceRef(accountId, { kind: 'anchor', balance: closing.balance, at: observedAt });
    result.anchored = true;
  }
  await rebaseOpening(store, accountId);
  notifyLedgerChange();
  // Like SMS capture: sync the new entries, then let the AI suggest categories for any left without one.
  void syncNow()
    .then(() => categoriseWithAi())
    .catch(() => {});
  return result;
}
