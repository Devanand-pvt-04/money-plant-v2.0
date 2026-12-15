import * as Crypto from 'expo-crypto';
import { categoryForKey } from '@money-plant/categoriser';
import { amountInLine, dateKey, lineNamesADay, maskLine, needsAi, readLine, type LineContext, type LineDraft } from '@money-plant/core';
import { aiCategories } from './ai-categorise';
import { waitForJob } from './ai-jobs';
import { aiEnabled } from './ai-settings';
import { flatten, listCategories } from './categories';
import { homeCurrency } from './home-currency';
import type { AccountBalance } from './ledger';
import { listPeople } from './people';
import { supabase } from './supabase';

/** How long Quick add waits for AI before filling in what the phone read itself (decision 0051). */
const WAIT_MS = 10_000;

/** The runner's checked draft (supabase/functions/ai-runner/draft.ts). */
interface AiDraft {
  amount: string | null;
  direction: 'debit' | 'credit' | null;
  date: string | null;
  payee: string | null;
  key: string | null;
  account: string | null;
  people: string[];
  paidBy: string | null;
  split: boolean;
}

export interface TypedEntry extends LineDraft {
  /** What goes in the note: the payee AI named, else the words the phone couldn't place, else the whole line. */
  note: string;
  /** How the line was read, for the one line under the form. */
  by: 'phone' | 'ai' | 'phone-no-answer' | 'phone-limit';
}

/**
 * AI-1 (decision 0051): turns a typed line into a draft for Quick add. The
 * phone reads what it can itself; only when something is left does it ask AI,
 * with people and accounts as placeholders, and it waits at most 10 seconds.
 * The phone's own reading always wins, and every AI field is checked again
 * here. Nothing is saved: the user checks the form and taps Save.
 */
export async function readTypedLine(line: string, accounts: readonly AccountBalance[]): Promise<TypedEntry> {
  const [tree, people] = await Promise.all([listCategories(), listPeople()]);
  const today = dateKey(new Date());
  const ctx: LineContext = {
    accounts: accounts.map((a) => ({ id: a.account.id, name: a.account.name })),
    people: people.map((p) => ({ id: p.account.id, name: p.account.name })),
    categories: flatten(tree).map((c) => ({ id: c.id, name: c.name, flow: c.flow })),
    today,
  };
  const local = readLine(line, ctx);
  const plainNote = local.rest || line.trim();
  if (!needsAi(local) || !(await aiEnabled())) return { ...local, note: plainNote, by: 'phone' };

  const masked = maskLine(line, ctx);
  const categories = await aiCategories();
  const id = Crypto.randomUUID();
  const { error } = await supabase.from('ai_jobs').insert({
    id,
    kind: 'draft_entry',
    payload: { line: masked.text, people: [...masked.people.keys()], accounts: [...masked.accounts.keys()], categories, today, currency: homeCurrency() },
  });
  if (error) return { ...local, note: plainNote, by: error.message.includes('ai_limit') ? 'phone-limit' : 'phone-no-answer' };
  const ai = await waitForJob<AiDraft>(id, WAIT_MS).catch(() => null);
  if (!ai) return { ...local, note: plainNote, by: 'phone-no-answer' };

  const flat = flatten(tree);
  const category = ai.key ? categoryForKey(flat, ai.key) : null;
  const person = (token: string | null) => (token ? (masked.people.get(token) ?? null) : null);
  const aiDate = ai.date && (ai.date === today || (lineNamesADay(line) && ai.date < today)) ? ai.date : null;
  const merged: LineDraft = {
    amountText: local.amountText ?? (ai.amount && amountInLine(ai.amount, line) ? ai.amount : null),
    direction: local.direction ?? ai.direction,
    date: local.date ?? aiDate,
    accountId: local.accountId ?? (ai.account ? (masked.accounts.get(ai.account) ?? null) : null),
    categoryId: local.categoryId ?? category?.id ?? null,
    peopleIds: local.peopleIds.length > 0 ? local.peopleIds : ai.people.map(person).filter((p): p is string => p !== null),
    paidById: local.paidById ?? person(ai.paidBy),
    split: local.split || ai.split,
    rest: local.rest,
  };
  return { ...merged, note: ai.payee ?? plainNote, by: 'ai' };
}
