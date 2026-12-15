import { useSyncExternalStore } from 'react';
import { and, inArray, isNull } from 'drizzle-orm';
import {
  amountBand,
  localTime,
  normaliseMerchant,
  shareableVpa,
  timeOfDay,
  type AiCategoriseItem,
  type AiCategoriseResult,
} from '@money-plant/categoriser';
import { DEFAULT_CURRENCY } from '@money-plant/core';
import { merchantCache, transactions } from '@money-plant/db-schema';
import type { LedgerTransaction } from '@money-plant/matcher';
import { refreshIconJobs } from './ai-icons';
import { aiEnabled, onAiEnabledChange } from './ai-settings';
import { MERCHANT_RECHECK_DAYS, entryFeatures, flatten, listCategories, ownedAccountIds, recategoriseHistory, type EntryFeatures } from './categories';
import { getDb } from './db';
import { loadTransactions } from './ledger-store';
import { supabase } from './supabase';

const BATCH = 25;
const DAY = 24 * 60 * 60 * 1000;

/** Digits that could be an account or phone number never leave the phone. */
const cleanLabel = (label: string) => label.replace(/\d{4,}/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * What the AI may know about one payee: a cleaned shop name, a business UPI
 * ID, an amount band in the entry's own currency, a time of day and money in
 * or out. Shared by categorise and explain jobs (AI-3).
 */
export function aiItem(tx: LedgerTransaction, features: EntryFeatures, merchant = normaliseMerchant(tx.counterparty ?? '')): AiCategoriseItem {
  const { minuteOfDay } = localTime(tx.occurredAt, -new Date(tx.occurredAt).getTimezoneOffset());
  return {
    merchant,
    label: cleanLabel(tx.counterparty ?? ''),
    vpa: shareableVpa(features.vpa),
    // In the entry's own currency, never assumed to be rupees.
    amountBand: amountBand(features.amount, tx.postings[1 - features.categoryPostingIndex]?.currency ?? DEFAULT_CURRENCY),
    timeOfDay: timeOfDay(minuteOfDay),
    direction: features.direction,
  };
}

/** The category keys and names the AI picks from: the user's own, without system and custom ones. */
export async function aiCategories(): Promise<{ key: string; name: string }[]> {
  return flatten(await listCategories())
    .filter((c) => !c.system && c.key && !c.key.endsWith('custom'))
    .map((c) => ({ key: c.key!, name: c.name }));
}

export interface AiRunResult {
  asked: number;
  categorised: number;
  capped: boolean;
  /** Merchants queued for the AI and not answered yet. */
  waiting: number;
}

let running: Promise<AiRunResult> | null = null;

/** Merchants waiting for the AI after the last run, for the line in Activity. */
let waitingNow = 0;
const waitingListeners = new Set<() => void>();

function setWaiting(count: number) {
  if (count === waitingNow) return;
  waitingNow = count;
  for (const listener of waitingListeners) listener();
}

// Turning AI off clears the count straight away; nothing of the user's is queued after that.
onAiEnabledChange((on) => {
  if (!on) setWaiting(0);
});

/**
 * How many merchants are waiting for the AI to answer, so a slow or capped
 * AI reads as waiting, not as a bug. 0 while the AI is off.
 */
export function useAiWaiting(): number {
  return useSyncExternalStore(
    (listener) => {
      waitingListeners.add(listener);
      return () => waitingListeners.delete(listener);
    },
    () => waitingNow,
  );
}

/**
 * The last layer of CAT-2. Collects merchants on uncategorised business
 * entries that the phone hasn't asked about recently, asks the categorise
 * edge function (the shared dictionary, then the hosted AI, decisions 0012,
 * 0045 and 0047), caches the answers on the phone and re-runs the categoriser
 * over those entries. Merchants the AI hasn't answered yet aren't cached, so
 * they are asked about again on the next run. Payments to people are never
 * sent (CAT-4), and neither is anything but a cleaned shop name, a business
 * UPI ID, an amount band and a time of day. Safe to call often; concurrent
 * calls share one run.
 */
export function categoriseWithAi(): Promise<AiRunResult> {
  running ??= run()
    .then((result) => {
      setWaiting(result.waiting);
      return result;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

async function run(): Promise<AiRunResult> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return { asked: 0, categorised: 0, capped: false, waiting: 0 };
  // With AI off the function answers from the dictionary only and queues nothing (ACC-5).
  const ai = await aiEnabled();
  // CAT-1: icon suggestions for new categories ride along with each run.
  if (ai) await refreshIconJobs().catch(() => {});
  const db = await getDb();
  const owned = ownedAccountIds(db);
  const cached = new Map(db.select().from(merchantCache).all().map((row) => [row.merchant, row]));
  const recheckBefore = Date.now() - MERCHANT_RECHECK_DAYS * DAY;

  const rows = db
    .select()
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), isNull(transactions.categoryReason), inArray(transactions.kind, ['expense', 'income'])))
    .all();
  const items = new Map<string, AiCategoriseItem>();
  for (const tx of loadTransactions(db, rows)) {
    if (!tx.counterparty || tx.userSetFields.includes('category')) continue;
    const features = entryFeatures(tx, owned);
    if (!features || features.payeeKind === 'person') continue;
    const merchant = normaliseMerchant(tx.counterparty);
    if (merchant.length < 2 || /\d{6,}/.test(merchant) || items.has(merchant)) continue;
    const known = cached.get(merchant);
    if (known && (known.categoryKey !== null || Date.parse(known.checkedAt) > recheckBefore)) continue;
    items.set(merchant, aiItem(tx, features, merchant));
  }

  // Cached answers from an earlier run may not have been applied yet.
  let categorised = await recategoriseHistory({ uncategorisedOnly: true });
  if (items.size === 0) {
    return { asked: 0, categorised, capped: false, waiting: 0 };
  }

  const categories = await aiCategories();
  const pending = [...items.values()];
  let capped = false;
  let waiting = 0;
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    const { data: response, error } = await supabase.functions.invoke<{ results: AiCategoriseResult[]; pending?: string[]; capped?: boolean; retryLater?: boolean }>(
      'categorise',
      { body: { items: batch, categories, ai } },
    );
    if (error || !response) throw error ?? new Error('No answer from the categorise function');
    const checkedAt = new Date().toISOString();
    const answered = new Map(response.results.map((r) => [r.merchant, r]));
    const queued = new Set(response.pending ?? []);
    waiting += queued.size;
    db.transaction((t) => {
      for (const item of batch) {
        const result = answered.get(item.merchant);
        // Waiting for the AI, or the function was busy: asked again next time.
        if (!result && (queued.has(item.merchant) || response.capped || response.retryLater)) continue;
        const values = {
          categoryKey: result?.key ?? null,
          displayName: result?.name ?? null,
          confidence: result?.confidence ?? 0,
          source: result?.source ?? 'ai',
          checkedAt,
        };
        t.insert(merchantCache)
          .values({ merchant: item.merchant, ...values })
          .onConflictDoUpdate({ target: merchantCache.merchant, set: values })
          .run();
      }
    });
    if (response.capped) {
      capped = true;
      break;
    }
  }
  categorised += await recategoriseHistory({ uncategorisedOnly: true });
  return { asked: items.size, categorised, capped, waiting };
}
