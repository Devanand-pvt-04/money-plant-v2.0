import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { dateKey, dateOf, provisionalCreditBy, rescueClock, startOfDate, type DateKey, type RescueClock } from '@money-plant/core';
import { accounts, disputes, postings, transactions, type DisputeState, type LocalDispute } from '@money-plant/db-schema';
import { getDb } from './db';
import { notifyLedgerChange } from './events';
import { derivedId } from './ids';
import { rebaseOpening } from './ledger-store';
import { cancelScheduled, notifyAt } from './notifications';

/**
 * HOME-7 (decision 0064): a debit the user says they didn't make. The entry
 * stays in the ledger with its category, since the money really left; a
 * dispute row tracks the steps and reference numbers, and the state turns to
 * "Money back" when a refund links to the entry (LED-5) or the user says so.
 */

export type RescueStep = 'block' | 'call1930' | 'portal' | 'bank';
export const RESCUE_STEPS: readonly RescueStep[] = ['block', 'call1930', 'portal', 'bank'];

export interface Dispute {
  id: string;
  entryId: string;
  reportedAt: string;
  steps: Partial<Record<RescueStep, string>>;
  bankRef: string | null;
  cyberRef: string | null;
  state: DisputeState;
  /** A refund that LED-5 linked to the entry. */
  refundId: string | null;
}

const REMINDER = 'dispute:';

function parseSteps(text: string): Partial<Record<RescueStep, string>> {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    return Object.fromEntries(RESCUE_STEPS.flatMap((s) => (typeof value?.[s] === 'string' ? [[s, value[s] as string]] : [])));
  } catch {
    return {};
  }
}

/** The refund LED-5 linked to each of these entries, if any. */
function refundsOf(db: Awaited<ReturnType<typeof getDb>>, entryIds: string[]): Map<string, string> {
  if (entryIds.length === 0) return new Map();
  const rows = db
    .select({ id: transactions.id, of: transactions.categoryRuleId })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.categoryReason, 'refund'), inArray(transactions.categoryRuleId, entryIds)))
    .all();
  return new Map(rows.flatMap((r) => (r.of ? [[r.of, r.id]] : [])));
}

function toDispute(row: LocalDispute, refundId: string | null): Dispute {
  return {
    id: row.id,
    entryId: row.transactionId,
    reportedAt: row.reportedAt,
    steps: parseSteps(row.steps),
    bankRef: row.bankRef,
    cyberRef: row.cyberRef,
    // A linked refund means the money came back, whatever was saved.
    state: refundId && row.state === 'open' ? 'money_back' : row.state,
    refundId,
  };
}

export async function getDispute(entryId: string): Promise<Dispute | null> {
  const db = await getDb();
  const row = db.select().from(disputes).where(and(eq(disputes.transactionId, entryId), isNull(disputes.deletedAt))).get();
  if (!row) return null;
  return toDispute(row, refundsOf(db, [entryId]).get(entryId) ?? null);
}

/** Every live dispute, newest first. */
export async function listDisputes(): Promise<Dispute[]> {
  const db = await getDb();
  const rows = db.select().from(disputes).where(isNull(disputes.deletedAt)).orderBy(sql`${disputes.reportedAt} desc`).all();
  const refunds = refundsOf(db, rows.map((r) => r.transactionId));
  return rows.map((r) => toDispute(r, refunds.get(r.transactionId) ?? null));
}

/** Entries with an open dispute, which the check-up and usual spending leave out. */
export async function openDisputeEntryIds(): Promise<Set<string>> {
  return new Set((await listDisputes()).filter((d) => d.state === 'open').map((d) => d.entryId));
}

/** Brings back an entry removed by a one-tap "Not mine", so the money it took stays on the books. */
export async function restoreEntry(entryId: string): Promise<boolean> {
  const db = await getDb();
  const row = db.select({ deletedAt: transactions.deletedAt }).from(transactions).where(eq(transactions.id, entryId)).get();
  if (!row) return false;
  if (row.deletedAt === null) return true;
  db.update(transactions)
    .set({ deletedAt: null, dirty: 1, rev: sql`${transactions.rev} + 1` })
    .where(eq(transactions.id, entryId))
    .run();
  const accountIds = db.select({ id: postings.accountId }).from(postings).where(eq(postings.transactionId, entryId)).all();
  for (const { id } of accountIds) rebaseOpening(db, id);
  notifyLedgerChange();
  return true;
}

/** Starts the rescue for an entry, or returns its dispute when one exists. */
export async function startDispute(entryId: string): Promise<Dispute> {
  const existing = await getDispute(entryId);
  if (existing) return existing;
  await restoreEntry(entryId);
  const db = await getDb();
  const now = new Date().toISOString();
  const id = await derivedId(`dispute:${entryId}`);
  const values = { id, transactionId: entryId, reportedAt: now, steps: '{}', bankRef: null, cyberRef: null, state: 'open' as const, createdAt: now, deletedAt: null, dirty: 1 };
  db.insert(disputes)
    .values(values)
    .onConflictDoUpdate({ target: disputes.id, set: { ...values, rev: sql`${disputes.rev} + 1` } })
    .run();
  notifyLedgerChange();
  return (await getDispute(entryId))!;
}

async function update(entryId: string, change: Partial<Pick<LocalDispute, 'steps' | 'bankRef' | 'cyberRef' | 'state'>>): Promise<void> {
  const db = await getDb();
  db.update(disputes)
    .set({ ...change, dirty: 1, rev: sql`${disputes.rev} + 1` })
    .where(and(eq(disputes.transactionId, entryId), isNull(disputes.deletedAt)))
    .run();
  notifyLedgerChange();
}

/** Ticks or unticks a step. */
export async function setStep(entryId: string, step: RescueStep, done: boolean): Promise<void> {
  const d = await getDispute(entryId);
  if (!d) return;
  const steps = { ...d.steps };
  if (done) steps[step] = new Date().toISOString();
  else delete steps[step];
  await update(entryId, { steps: JSON.stringify(steps) });
}

const cleanRef = (text: string): string | null => text.trim().slice(0, 100) || null;

export async function setRefs(entryId: string, refs: { bankRef?: string; cyberRef?: string }): Promise<void> {
  await update(entryId, {
    ...(refs.bankRef !== undefined ? { bankRef: cleanRef(refs.bankRef) } : {}),
    ...(refs.cyberRef !== undefined ? { cyberRef: cleanRef(refs.cyberRef) } : {}),
  });
}

export async function setDisputeState(entryId: string, state: DisputeState): Promise<void> {
  await update(entryId, { state });
  if (state !== 'open') await cancelScheduled(`${REMINDER}${entryId}`);
}

/** Takes a dispute back ("I made it after all"). The entry stays as it is. */
export async function dropDispute(entryId: string): Promise<void> {
  const db = await getDb();
  db.update(disputes)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${disputes.rev} + 1` })
    .where(eq(disputes.transactionId, entryId))
    .run();
  await cancelScheduled(`${REMINDER}${entryId}`);
  notifyLedgerChange();
}

/** The clock for an entry's debit date. */
export function clockFor(occurredAt: string, today: DateKey = dateKey(new Date())): RescueClock {
  return rescueClock(dateOf(occurredAt), today);
}

/**
 * Once the bank has been told: a reminder at 10 am on the day the money should
 * have come back for now, while the bank decides.
 */
export async function remindCreditBack(entryId: string, occurredAt: string, card: boolean): Promise<DateKey> {
  const by = provisionalCreditBy(dateOf(occurredAt), dateKey(new Date()), card);
  const at = startOfDate(by);
  at.setHours(10, 0, 0, 0);
  await notifyAt({
    id: `${REMINDER}${entryId}`,
    channel: 'reminders',
    at,
    title: 'Has the money come back?',
    body: 'The bank should have credited the disputed payment back by today. If not, call them with your complaint number.',
    data: { url: `/rescue/${entryId}` },
  }).catch(() => {});
  return by;
}

/** The user's own account or card an entry took money from. */
export async function entryAccount(entryId: string): Promise<{ id: string; name: string; type: string; last4: string | null } | null> {
  const db = await getDb();
  const row = db
    .select({ id: accounts.id, name: accounts.name, type: accounts.type, last4: accounts.last4 })
    .from(postings)
    .innerJoin(accounts, eq(accounts.id, postings.accountId))
    .where(and(eq(postings.transactionId, entryId), inArray(accounts.type, ['bank', 'credit_card', 'wallet', 'cash', 'loan', 'custom'])))
    .get();
  return row ?? null;
}
