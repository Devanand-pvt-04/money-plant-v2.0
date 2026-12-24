import * as Crypto from 'expo-crypto';
import { dateKey, isDateKey, maskLine, readAfford, type DateKey } from '@money-plant/core';
import { aiCategories } from './ai-categorise';
import { waitForJob } from './ai-jobs';
import { aiEnabled } from './ai-settings';
import { homeCurrency } from './home-currency';
import { listAccountBalances } from './ledger';
import { listPeople } from './people';
import { supabase } from './supabase';

/** How long a question waits for AI before opening with what the phone read (decision 0051). */
const WAIT_MS = 10_000;

export interface AffordDraft {
  amountText: string | null;
  date: DateKey | null;
  parts: number | null;
  card: boolean;
  what: string;
  by: 'phone' | 'ai' | 'phone-no-answer' | 'phone-limit';
}

/** The runner's checked afford reading (supabase/functions/ai-runner/ask.ts). */
type AiAfford = { answerable: boolean; afford?: { amount: string | null; date: string | null; parts: number | null } | null };

/**
 * HOME-6 (decision 0059): "can I afford a 24k phone next week", typed in Ask
 * or Quick add, opens "Can I afford it?" filled in. The phone reads the
 * amount, simple dates and parts itself; only when words are left that it
 * can't place does it ask AI, through the ask job with people and accounts
 * as placeholders, waiting at most 10 seconds. The phone's own reading
 * always wins, and the answer itself is worked out on the phone.
 */
export async function readAffordQuestion(question: string): Promise<AffordDraft> {
  const today = dateKey(new Date());
  const local = readAfford(question, today);
  const phone = (by: AffordDraft['by']): AffordDraft => ({ amountText: local.amountText, date: local.date, parts: local.parts, card: local.card, what: local.what, by });
  if (!local.unread || !(await aiEnabled())) return phone('phone');

  const [balances, people] = await Promise.all([listAccountBalances(), listPeople()]);
  const masked = maskLine(question, {
    accounts: balances.map((a) => ({ id: a.account.id, name: a.account.name })),
    people: people.map((p) => ({ id: p.account.id, name: p.account.name })),
  });
  const id = Crypto.randomUUID();
  const { error } = await supabase.from('ai_jobs').insert({
    id,
    kind: 'ask',
    payload: {
      question: masked.text,
      people: [...masked.people.keys()],
      accounts: [...masked.accounts.keys()],
      categories: await aiCategories(),
      today,
      currency: homeCurrency(),
    },
  });
  if (error) return phone(error.message.includes('ai_limit') ? 'phone-limit' : 'phone-no-answer');
  const ai = await waitForJob<AiAfford>(id, WAIT_MS).catch(() => null);
  const read = ai?.afford;
  if (!read) return phone('phone-no-answer');
  return {
    amountText: local.amountText ?? read.amount,
    date: local.date ?? (read.date && isDateKey(read.date) && read.date >= today ? read.date : null),
    parts: local.parts ?? read.parts,
    card: local.card,
    what: local.what,
    by: 'ai',
  };
}

/** Route params for the "Can I afford it?" screen. */
export function affordParams(draft: AffordDraft): Record<string, string> {
  const params: Record<string, string> = { by: draft.by };
  if (draft.amountText) params.amount = draft.amountText;
  if (draft.date) params.date = draft.date;
  if (draft.parts) params.parts = String(draft.parts);
  if (draft.card) params.card = '1';
  if (draft.what) params.what = draft.what;
  return params;
}
