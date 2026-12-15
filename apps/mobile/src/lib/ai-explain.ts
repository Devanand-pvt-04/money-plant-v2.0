import * as Crypto from 'expo-crypto';
import { categoryForKey } from '@money-plant/categoriser';
import type { LedgerTransaction } from '@money-plant/matcher';
import { aiCategories, aiItem } from './ai-categorise';
import { aiEnabled } from './ai-settings';
import { entryFeatures, flatten, listCategories, recategoriseHistory, type CategoryNode, type EntryFeatures } from './categories';
import { editEntry, setCategoryForEntries } from './entries';
import { createRule, updateRule } from './rules-store';
import { supabase } from './supabase';

/** How long the phone waits for an answer before the payee simply stays as written (AI-0). */
const WAIT_MS = 30_000;
/** Below this the answer is shown as "Not sure" (decision 0051). */
export const SURE_AT = 0.6;

/** The runner's checked answer (supabase/functions/ai-runner/explain.ts). */
export interface ExplainAnswer {
  name: string | null;
  business: string | null;
  key: string | null;
  reason: string | null;
  confidence: number;
}

export interface Explanation extends ExplainAnswer {
  /** The user's own category for the answer's key, if they have one. */
  category: CategoryNode | null;
}

export type ExplainOutcome = { kind: 'answer'; explanation: Explanation } | { kind: 'limit' } | { kind: 'none' };

/** Answers already given in this session, by entry, so reopening an entry doesn't ask again. */
const answered = new Map<string, Explanation>();

export const knownExplanation = (txId: string): Explanation | null => answered.get(txId) ?? null;

/**
 * AI-3 (decision 0051): whether "What is this?" is offered for an entry. Only
 * for a business payee that a rule, the user or the dictionary hasn't already
 * explained, and only while AI is on. Payments to people are never sent (CAT-4).
 */
export function canExplain(tx: LedgerTransaction, owned: ReadonlySet<string>): EntryFeatures | null {
  if (!tx.counterparty || tx.counterparty.trim().length < 2) return null;
  if (tx.categoryReason === 'user' || tx.categoryReason === 'rule' || tx.categoryReason === 'dictionary' || tx.categoryReason === 'refund') return null;
  const features = entryFeatures(tx, owned);
  return features && features.payeeKind === 'business' ? features : null;
}

/**
 * Queues one explain job and waits for its answer over Realtime, for at most
 * 30 seconds. Sends only what a categorise job sends for this payee. Any
 * failure (AI off, offline, no answer in time, a bad answer) returns "none",
 * and the payee stays as written.
 */
export async function explainEntry(tx: LedgerTransaction, features: EntryFeatures): Promise<ExplainOutcome> {
  const known = answered.get(tx.id);
  if (known) return { kind: 'answer', explanation: known };
  if (!(await aiEnabled())) return { kind: 'none' };
  const categories = await aiCategories();
  if (categories.length === 0) return { kind: 'none' };
  const id = Crypto.randomUUID();
  const { error } = await supabase.from('ai_jobs').insert({ id, kind: 'explain', payload: { item: aiItem(tx, features), categories } });
  if (error) return error.message.includes('ai_limit') ? { kind: 'limit' } : { kind: 'none' };

  const answer = await waitForJob(id);
  if (!answer) return { kind: 'none' };
  const tree = flatten(await listCategories());
  const explanation: Explanation = { ...answer, category: answer.key ? ((categoryForKey(tree, answer.key) as CategoryNode | null) ?? null) : null };
  answered.set(tx.id, explanation);
  return { kind: 'answer', explanation };
}

type JobRow = { status: string; result: ExplainAnswer | null };

async function readJob(id: string): Promise<JobRow | null> {
  const { data, error } = await supabase.from('ai_jobs').select('status, result').eq('id', id).maybeSingle();
  return error ? null : (data as JobRow | null);
}

function waitForJob(id: string): Promise<ExplainAnswer | null> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (row: JobRow | null) => {
      if (finished || !row || row.status === 'queued' || row.status === 'running') return;
      finished = true;
      clearTimeout(timer);
      clearInterval(poll);
      void supabase.removeChannel(channel);
      resolve(row.status === 'done' ? row.result : null);
    };
    const channel = supabase
      .channel(`ai-explain:${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ai_jobs', filter: `id=eq.${id}` }, (change) => finish(change.new as JobRow))
      .subscribe();
    // Realtime can miss an update while it connects; a slow look every 5 seconds catches it.
    const poll = setInterval(() => void readJob(id).then(finish), 5_000);
    const timer = setTimeout(() => {
      void readJob(id).then((row) => {
        if (!finished) finish(row && (row.status === 'done' || row.status === 'failed') ? row : { status: 'failed', result: null });
      });
    }, WAIT_MS);
  });
}

/**
 * The user accepts an answer: the entry takes the category and, when the
 * answer named the business, a note with its name. A rule for this payee
 * (CAT-3) carries both to later payments. Nothing is shared with other users.
 */
export async function acceptExplanation(tx: LedgerTransaction, explanation: Explanation): Promise<void> {
  if (!explanation.category) return;
  const { offer } = await setCategoryForEntries([tx.id], explanation.category.id);
  const note = explanation.name && explanation.name.toLowerCase() !== tx.counterparty?.trim().toLowerCase() ? explanation.name : null;
  if (note && !tx.note) await editEntry(tx.id, { note });
  if (offer) {
    const ruleId = await createRule({ match: offer, categoryId: explanation.category.id });
    if (note) await updateRule(ruleId, { note });
    await recategoriseHistory();
  }
  answered.delete(tx.id);
}
