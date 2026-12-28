import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { likeliestCategories, localTime, type PickedEntry } from '@money-plant/categoriser';
import { dateKey, DEFAULT_CURRENCY, suspectReasonText } from '@money-plant/core';
import { transactions } from '@money-plant/db-schema';
import type { IngestResult, LedgerTransaction } from '@money-plant/matcher';
import { canPostEntryNotifications, postEntryNotification, postEntrySummary, type EntryAnswer } from '../../modules/sms-reader';
import { formatAmount } from '@/components/format';
import { transactionTitle } from '@/components/transaction-item';
import { aiEnabled } from './ai-settings';
import { categoriseWithAi } from './ai-categorise';
import { entryFeatures, flatten, listCategories, ownedAccountIds, systemIds } from './categories';
import { getDb } from './db';
import { confirmEntry, setCategoryForEntries } from './entries';
import { entryNotifySettings } from './entry-notify-settings';
import { entryQuestion, removedQuestion, wasThisYouQuestion, type EntryFacts } from './entry-question';
import { answeredMine, suspectFor, takeSuspectSlot } from './suspect';
import { kvGet, kvSet } from './kv';
import { countPending, deleteTransaction, getTransaction } from './ledger';
import { loadTransactions } from './ledger-store';
import { widgetUri } from '../widgets/links';

/**
 * CAP-13 (decision 0059): a captured entry's notification asks what Review
 * would ask, and one-tap answers come back through the capture task. The
 * buttons come from the phone (the entry's category, or the user's own
 * likeliest picks); the AI only updates the notification in place when its
 * categorise answer arrives within a few seconds.
 */

const DAILY_LIMIT = 20;
const COUNT_KEY = 'entry_notify.today';
/** How long after posting an AI answer may still change the notification. */
const AI_WINDOW_MS = 8_000;
const HISTORY_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

const offsetOf = (iso: string) => -new Date(iso).getTimezoneOffset();

/** What a posted notification asked, so the AI pass knows whether to update it. */
export interface Asked {
  entryId: string;
  /** The category wasn't known when it was posted. */
  unknown: boolean;
  postedAt: number;
}

async function takeDailySlot(): Promise<boolean> {
  const today = dateKey(new Date());
  let count = 0;
  try {
    const saved = JSON.parse((await kvGet(COUNT_KEY)) ?? 'null') as { day?: string; count?: number } | null;
    if (saved?.day === today && typeof saved.count === 'number') count = saved.count;
  } catch {
    // A broken counter starts again.
  }
  await kvSet(COUNT_KEY, JSON.stringify({ day: today, count: count + 1 }));
  return count < DAILY_LIMIT;
}

/** CAP-13: the categories the user picked or confirmed in the last 90 days, oldest first. */
async function pickedHistory(): Promise<PickedEntry[]> {
  const db = await getDb();
  const owned = ownedAccountIds(db);
  const system = await systemIds();
  const since = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString();
  const rows = db
    .select()
    .from(transactions)
    .where(
      and(
        isNull(transactions.deletedAt),
        inArray(transactions.kind, ['expense', 'income']),
        gte(transactions.occurredAt, since),
        or(eq(transactions.status, 'confirmed'), eq(transactions.categoryReason, 'user')),
      ),
    )
    .orderBy(sql`${transactions.occurredAt} asc`)
    .all();
  return loadTransactions(db, rows).flatMap((tx): PickedEntry[] => {
    const f = entryFeatures(tx, owned);
    if (!f) return [];
    const leg = tx.postings[f.categoryPostingIndex]!;
    if (system.has(leg.accountId)) return [];
    return [
      {
        categoryId: leg.accountId,
        direction: f.direction,
        payeeKind: f.payeeKind,
        amount: f.amount,
        currency: tx.postings[1 - f.categoryPostingIndex]?.currency ?? DEFAULT_CURRENCY,
        minuteOfDay: localTime(tx.occurredAt, offsetOf(tx.occurredAt)).minuteOfDay,
      },
    ];
  });
}

async function factsOf(id: string): Promise<{ facts: EntryFacts; tx: LedgerTransaction } | null> {
  const row = await getTransaction(id);
  if (!row) return null;
  const { tx } = row;
  const kind = tx.kind;
  if (kind !== 'expense' && kind !== 'income' && kind !== 'transfer') return null;
  const db = await getDb();
  const system = await systemIds();
  const features = entryFeatures(tx, ownedAccountIds(db));
  const known = row.category && !system.has(row.category.id) ? row.category : null;
  const leaf = new Map(flatten(await listCategories()).map((c) => [c.id, c.name]));
  const person = features?.payeeKind === 'person' || tx.reviewReason === 'person';
  let likeliest: { id: string; name: string }[] = [];
  if (!known && !person && features) {
    const ids = likeliestCategories(await pickedHistory(), {
      direction: features.direction,
      payeeKind: features.payeeKind,
      amount: features.amount,
      currency: tx.postings[1 - features.categoryPostingIndex]?.currency ?? DEFAULT_CURRENCY,
      minuteOfDay: localTime(tx.occurredAt, offsetOf(tx.occurredAt)).minuteOfDay,
    });
    likeliest = ids.flatMap((cid) => (leaf.has(cid) ? [{ id: cid, name: leaf.get(cid)! }] : []));
  }
  const leg = row.legs[0];
  const amount = leg ? Math.abs(leg.amount) : Math.abs(tx.postings[0]?.amount ?? 0);
  return {
    tx,
    facts: {
      id: tx.id,
      kind,
      direction: features?.direction ?? (leg && leg.amount > 0 ? 'credit' : 'debit'),
      amount: formatAmount(amount, leg?.currency ?? tx.postings[0]?.currency ?? DEFAULT_CURRENCY),
      payee: transactionTitle(row),
      person,
      category: known ? { id: known.id, name: leaf.get(known.id) ?? known.name } : null,
      byAi: tx.categoryReason === 'ai',
      likeliest,
    },
  };
}

function post(facts: EntryFacts): boolean {
  const question = entryQuestion(facts);
  if (!question) return false;
  return postEntryNotification({ entryId: facts.id, ...question, showOnLockScreen: entryNotifySettings().lockScreenAmounts });
}

/**
 * After a live capture: posts the entry's notification when "Notify me" asks
 * for it. Entries past the day's limit wait in Review, with one summary
 * notification saying how many.
 */
export async function notifyCaptured(result: IngestResult | null): Promise<Asked | null> {
  if (!canPostEntryNotifications || !result || result.outcome !== 'created') return null;
  const { mode } = entryNotifySettings();
  if (mode === 'off') return null;
  const found = await factsOf(result.transactionId);
  if (!found) return null;
  const { facts, tx } = found;
  if (facts.kind === 'transfer') return null;
  // HOME-7: a debit that looks odd asks "Was this you?", in either mode, up to three a day.
  if (facts.direction === 'debit') {
    const reasons = await suspectFor(facts.id).catch(() => []);
    if (reasons.length > 0 && (await takeSuspectSlot())) {
      const question = wasThisYouQuestion(facts, suspectReasonText(reasons));
      if (postEntryNotification({ entryId: facts.id, ...question, showOnLockScreen: entryNotifySettings().lockScreenAmounts })) return null;
    }
  }
  if (mode === 'needed' && tx.status !== 'pending') return null;
  if (!(await takeDailySlot())) {
    const waiting = await countPending();
    if (waiting > 0) postEntrySummary(`${waiting} ${waiting === 1 ? 'entry' : 'entries'} to check`, 'Open Review to answer them.', widgetUri('/review'));
    return null;
  }
  if (!post(facts)) return null;
  return { entryId: facts.id, unknown: !facts.category && !facts.person, postedAt: Date.now() };
}

/**
 * The AI part: when the category wasn't known, the capture task's categorise
 * run may have answered. If it did within the window, the notification is
 * posted again in place with the AI's guess; if the AI queued the payee, one
 * more run is made before the window closes. Without AI, nothing changes.
 */
export async function updateWithAi(asked: Asked | null): Promise<void> {
  if (!asked?.unknown || !(await aiEnabled())) return;
  const refresh = async () => {
    const found = await factsOf(asked.entryId);
    if (!found || found.tx.status === 'confirmed' || !found.facts.category) return false;
    if (Date.now() - asked.postedAt > AI_WINDOW_MS) return true;
    post(found.facts);
    return true;
  };
  if (await refresh()) return;
  const wait = asked.postedAt + AI_WINDOW_MS - 2_000 - Date.now();
  if (wait <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, wait));
  await categoriseWithAi().catch(() => {});
  await refresh();
}

/** A one-tap answer from the notification, saved like the same answer in Review. */
export async function answerEntry(entryId: string, answer: EntryAnswer, categoryId?: string): Promise<void> {
  const row = await getTransaction(entryId);
  if (!row) return;
  if (answer === 'confirm') await confirmEntry(entryId);
  else if (answer === 'mine') await answeredMine(entryId);
  else if (answer === 'remove') {
    const found = await factsOf(entryId);
    await deleteTransaction(entryId);
    // HOME-7: in case the money really left, a way to the rescue (which brings the entry back).
    if (found?.facts.direction === 'debit' && canPostEntryNotifications) {
      postEntryNotification({ entryId, ...removedQuestion(found.facts), showOnLockScreen: entryNotifySettings().lockScreenAmounts });
    }
  } else if (answer === 'category' && categoryId) await setCategoryForEntries([entryId], categoryId);
}
