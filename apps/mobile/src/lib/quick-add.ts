import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { accounts, postings, transactions } from '@money-plant/db-schema';
import { listCategories, type CategoryNode } from './categories';
import { getDb } from './db';
import { kvGet, kvSet } from './kv';
import { listAccountBalances, type AccountBalance } from './ledger';

const LAST_ACCOUNT_KEY = 'quickAdd.account';
/** How many recent entries the suggestions learn from. */
const RECENT = 300;
/** Entries within this many minutes of the current time of day count extra. */
const NEAR_MINUTES = 90;

export interface QuickAddDefaults {
  accounts: AccountBalance[];
  accountId: string | null;
  /** Most likely categories first: spending (with not-spending) for a spend, income for money in. */
  suggestions: { debit: CategoryNode[]; credit: CategoryNode[] };
  /** Why the first suggestion leads, in a few words. */
  hint: { debit: string | null; credit: string | null };
}

const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** The category of each of the latest entries, with its kind and time. */
async function recentCategoryUse(): Promise<{ kind: string; occurredAt: string; categoryId: string }[]> {
  const db = await getDb();
  const recent = db
    .select({ id: transactions.id, kind: transactions.kind, occurredAt: transactions.occurredAt })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), inArray(transactions.kind, ['expense', 'income'])))
    .orderBy(desc(transactions.occurredAt))
    .limit(RECENT)
    .all();
  if (recent.length === 0) return [];
  const legs = db
    .select({ transactionId: postings.transactionId, accountId: postings.accountId })
    .from(postings)
    .innerJoin(accounts, eq(accounts.id, postings.accountId))
    .where(and(inArray(postings.transactionId, recent.map((r) => r.id)), eq(accounts.type, 'category')))
    .all();
  const categoryOf = new Map(legs.map((l) => [l.transactionId, l.accountId]));
  return recent.flatMap((r) => {
    const categoryId = categoryOf.get(r.id);
    return categoryId ? [{ kind: r.kind, occurredAt: r.occurredAt, categoryId }] : [];
  });
}

/**
 * CAP-7 smart defaults: the account used last time (else Cash), and the
 * categories the user picks most, weighted toward this time of day.
 */
export async function quickAddDefaults(now = new Date()): Promise<QuickAddDefaults> {
  const [balances, tree, recent, last] = await Promise.all([listAccountBalances(), listCategories(), recentCategoryUse(), kvGet(LAST_ACCOUNT_KEY)]);
  const accounts = balances.filter((b) => b.account.type !== 'loan');
  const accountId =
    accounts.find((b) => b.account.id === last)?.account.id ?? accounts.find((b) => b.account.type === 'cash')?.account.id ?? accounts[0]?.account.id ?? null;

  const categories = tree.flatMap((root) => [root, ...root.children]);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nowMinutes = minutesOfDay(now);
  const rank = (kind: 'expense' | 'income') => {
    const fits = (c: CategoryNode) => (kind === 'income' ? c.flow === 'income' : c.flow !== 'income');
    const score = new Map<string, number>();
    const near = new Map<string, number>();
    for (const row of recent) {
      const category = byId.get(row.categoryId);
      if (row.kind !== kind || !category || !fits(category)) continue;
      const gap = Math.abs(minutesOfDay(new Date(row.occurredAt)) - nowMinutes);
      const isNear = Math.min(gap, 1440 - gap) <= NEAR_MINUTES;
      score.set(category.id, (score.get(category.id) ?? 0) + (isNear ? 3 : 1));
      if (isNear) near.set(category.id, (near.get(category.id) ?? 0) + 1);
    }
    const used = [...score].sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)!);
    // Filled up with the top-level categories, so a new user still gets choices.
    const rest = tree.filter((c) => fits(c) && !used.includes(c));
    const top = used[0];
    const hint = top && (near.get(top.id) ?? 0) >= 2 ? `${top.name} is picked because you often use it around this time.` : null;
    return { list: [...used, ...rest], hint };
  };
  const debit = rank('expense');
  const credit = rank('income');
  return { accounts, accountId, suggestions: { debit: debit.list, credit: credit.list }, hint: { debit: debit.hint, credit: credit.hint } };
}

export function rememberAccount(accountId: string): Promise<void> {
  return kvSet(LAST_ACCOUNT_KEY, accountId);
}
