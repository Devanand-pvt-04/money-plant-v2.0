import * as Crypto from 'expo-crypto';
import { and, isNull, sql } from 'drizzle-orm';
import { categoryForKey } from '@money-plant/categoriser';
import { EMPTY_QUERY, currencyInfo, dateKey, maskLine, parseMoney, readQuestion, type AskContext, type AskGroup, type AskMeasure, type AskQuery } from '@money-plant/core';
import { transactions } from '@money-plant/db-schema';
import { aiCategories } from './ai-categorise';
import { waitForJob } from './ai-jobs';
import { aiEnabled } from './ai-settings';
import { flatten, listCategories } from './categories';
import { getDb } from './db';
import { homeCurrency } from './home-currency';
import { listAccountBalances } from './ledger';
import { listPeople } from './people';
import { supabase } from './supabase';

/** How long Activity waits for AI before answering with what the phone read itself (decision 0051). */
const WAIT_MS = 10_000;

/** The runner's checked query (supabase/functions/ai-runner/ask.ts). */
type AiQuery =
  | { answerable: false }
  | {
      answerable: true;
      from: string | null;
      to: string | null;
      flow: 'out' | 'in';
      categories: string[];
      accounts: string[];
      people: string[];
      words: string[];
      min: string | null;
      max: string | null;
      measure: AskMeasure;
      groupBy: AskGroup;
    };

export interface Asked {
  question: string;
  query: AskQuery;
  /** How the question was read, for the line under the answer. */
  by: 'phone' | 'ai' | 'phone-no-answer' | 'phone-limit' | 'not-about-money';
  /** Names of the categories, accounts and people the query uses, for its chips. */
  names: ReadonlyMap<string, string>;
}

/** Whether every word is in some payee: then "how much on swiggy" needs no AI. */
async function allKnownPayees(words: readonly string[]): Promise<boolean> {
  const db = await getDb();
  return words.every((word) => {
    const plain = word.replace(/[%_\\]/g, '');
    if (plain.length < 3) return false;
    return (
      db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(isNull(transactions.deletedAt), sql`lower(${transactions.counterparty}) like ${`%${plain}%`}`))
        .limit(1)
        .all().length > 0
    );
  });
}

/**
 * AI-2 (decision 0051): turns a question into a query that Activity runs on
 * the phone's own ledger. The phone reads what it can itself; only when words
 * are left that aren't payees does it ask AI, with people and accounts as
 * placeholders, and it waits at most 10 seconds. The phone's own reading
 * always wins. AI only ever returns a query: every figure is worked out here.
 */
export async function askMoney(question: string): Promise<Asked> {
  const [tree, people, balances] = await Promise.all([listCategories(), listPeople(), listAccountBalances()]);
  const flat = flatten(tree);
  const currency = homeCurrency();
  const ctx: AskContext = {
    accounts: balances.map((a) => ({ id: a.account.id, name: a.account.name })),
    people: people.map((p) => ({ id: p.account.id, name: p.account.name })),
    categories: flat.map((c) => ({ id: c.id, name: c.name, flow: c.flow })),
    today: dateKey(new Date()),
    decimals: currencyInfo(currency).decimals,
  };
  const names = new Map<string, string>([...ctx.accounts, ...ctx.people, ...ctx.categories].map((n) => [n.id, n.name]));
  const reading = readQuestion(question, ctx);
  const local: AskQuery = { ...reading.query, words: reading.rest };
  const phone = (by: Asked['by']): Asked => ({ question, query: local, by, names });

  if (reading.rest.length === 0 || !(await aiEnabled()) || (await allKnownPayees(reading.rest))) return phone('phone');

  const masked = maskLine(question, ctx);
  const id = Crypto.randomUUID();
  const { error } = await supabase.from('ai_jobs').insert({
    id,
    kind: 'ask',
    payload: {
      question: masked.text,
      people: [...masked.people.keys()],
      accounts: [...masked.accounts.keys()],
      categories: await aiCategories(),
      today: ctx.today,
      currency,
    },
  });
  if (error) return phone(error.message.includes('ai_limit') ? 'phone-limit' : 'phone-no-answer');
  const ai = await waitForJob<AiQuery>(id, WAIT_MS).catch(() => null);
  if (!ai) return phone('phone-no-answer');
  if (!ai.answerable) return phone('not-about-money');

  const ids = (tokens: readonly string[], map: ReadonlyMap<string, string>) => tokens.flatMap((t) => (map.has(t) ? [map.get(t)!] : []));
  const categoryIds = ai.categories.flatMap((key) => {
    const found = categoryForKey(flat, key);
    return found ? [found.id] : [];
  });
  const minor = (text: string | null) => (text === null ? null : parseMoney(text, currency));
  const query: AskQuery = {
    ...EMPTY_QUERY,
    from: reading.dated ? local.from : ai.from && ai.from <= ctx.today ? ai.from : null,
    to: reading.dated ? local.to : ai.to && ai.to <= ctx.today ? ai.to : null,
    flow: local.flow === 'in' ? 'in' : ai.flow,
    categoryIds: local.categoryIds.length > 0 ? local.categoryIds : [...new Set(categoryIds)],
    accountIds: local.accountIds.length > 0 ? local.accountIds : ids(ai.accounts, masked.accounts),
    peopleIds: local.peopleIds.length > 0 ? local.peopleIds : ids(ai.people, masked.people),
    // AI's payee words come only from what was typed; with none, "diwali" isn't searched for.
    words: ai.words.filter((w) => question.toLowerCase().includes(w)),
    min: local.min ?? minor(ai.min),
    max: local.max ?? minor(ai.max),
    measure: local.measure !== 'total' ? local.measure : ai.measure,
    groupBy: local.groupBy !== 'none' ? local.groupBy : ai.groupBy,
  };
  return { question, query, by: 'ai', names };
}
