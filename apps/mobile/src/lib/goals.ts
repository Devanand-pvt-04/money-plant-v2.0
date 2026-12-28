import { and, eq, isNull, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { addMonths, dateKey, goalStatus, paise, paydayPlan, wholeUnits, type CurrencyCode, type GoalInput, type GoalKind, type GoalStatus, type MonthKey, type MonthReviewFacts, type Paise, type PaydayPlan } from '@money-plant/core';
import { goalAsides, goals, type LocalGoal } from '@money-plant/db-schema';
import { getDb } from './db';
import { notifyLedgerChange } from './events';
import { homeCurrency } from './home-currency';
import { derivedId } from './ids';
import { listAccountBalances } from './ledger';

/**
 * BUD-7 (decision 0064): goals and yearly costs, and the payday plan. A goal
 * linked to an account counts that account's money; any other adds up its
 * set-aside rows. Set-asides are labels: nothing moves, so the money stays in
 * the spending accounts and safe to spend takes it off (HOME-6).
 */

export interface GoalView {
  goal: LocalGoal;
  input: GoalInput;
  status: GoalStatus;
  accountName: string | null;
}

/** "2026-12-01" for today's month. */
export const monthStart = (today = dateKey(new Date())): string => `${today.slice(0, 7)}-01`;

export async function listGoals(): Promise<GoalView[]> {
  const db = await getDb();
  const today = dateKey(new Date());
  const month = monthStart(today);
  const rows = db.select().from(goals).where(isNull(goals.deletedAt)).all();
  if (rows.length === 0) return [];
  const asides = db
    .select({ goalId: goalAsides.goalId, month: goalAsides.month, amount: goalAsides.amountPaise })
    .from(goalAsides)
    .where(isNull(goalAsides.deletedAt))
    .all();
  const balances = rows.some((g) => g.accountId) ? await listAccountBalances() : [];
  const byAccount = new Map(balances.map((b) => [b.account.id, b]));
  return rows
    .map((goal): GoalView => {
      const mine = asides.filter((a) => a.goalId === goal.id);
      const account = goal.accountId ? byAccount.get(goal.accountId) : undefined;
      const progress = account ? (account.homeValue ?? account.value) : mine.reduce((s, a) => s + a.amount, 0);
      const input: GoalInput = {
        id: goal.id,
        name: goal.name,
        kind: goal.kind,
        target: paise(goal.targetPaise),
        dueOn: goal.dueOn,
        dueMonth: goal.dueMonth,
        dueDay: goal.dueDay,
        linked: !!account,
        progress: paise(Math.max(0, progress)),
        asideThisMonth: mine.some((a) => a.month === month && a.amount > 0),
        paused: goal.paused === 1,
        createdOn: dateKey(new Date(goal.createdAt)),
      };
      return { goal, input, status: goalStatus(input, today), accountName: account?.account.name ?? null };
    })
    .sort((a, b) => (a.status.due ?? '9999').localeCompare(b.status.due ?? '9999'));
}

/** Money set aside for goals that aren't linked to an account: still in the spending accounts, but spoken for. */
export async function setAsideTotal(): Promise<Paise> {
  return paise((await listGoals()).filter((g) => !g.input.linked).reduce((s, g) => s + g.input.progress, 0));
}

export interface GoalFields {
  name: string;
  kind: GoalKind;
  target: Paise;
  dueOn: string | null;
  dueMonth: number | null;
  dueDay: number | null;
  accountId: string | null;
}

export async function saveGoal(id: string | null, fields: GoalFields): Promise<string> {
  const name = fields.name.trim().slice(0, 80);
  if (!name) throw new Error('Give it a name');
  if (!(fields.target > 0)) throw new Error('Enter how much it needs');
  if (fields.kind === 'goal' && !fields.dueOn) throw new Error('Pick when you need it by');
  if (fields.kind === 'yearly' && !fields.dueMonth) throw new Error('Pick the month it is due');
  const db = await getDb();
  const values = {
    name,
    kind: fields.kind,
    targetPaise: fields.target,
    currency: homeCurrency(),
    dueOn: fields.kind === 'goal' ? fields.dueOn : null,
    dueMonth: fields.kind === 'yearly' ? fields.dueMonth : null,
    dueDay: fields.kind === 'yearly' ? (fields.dueDay ?? 1) : null,
    accountId: fields.accountId,
    dirty: 1,
  };
  if (id) {
    db.update(goals).set({ ...values, rev: sql`${goals.rev} + 1` }).where(eq(goals.id, id)).run();
  } else {
    id = Crypto.randomUUID();
    db.insert(goals).values({ id, ...values, paused: 0, createdAt: new Date().toISOString() }).run();
  }
  notifyLedgerChange();
  return id;
}

export async function setGoalPaused(id: string, paused: boolean): Promise<void> {
  const db = await getDb();
  db.update(goals).set({ paused: paused ? 1 : 0, dirty: 1, rev: sql`${goals.rev} + 1` }).where(eq(goals.id, id)).run();
  notifyLedgerChange();
}

export async function deleteGoal(id: string): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  db.transaction((t) => {
    t.update(goals).set({ deletedAt: now, dirty: 1, rev: sql`${goals.rev} + 1` }).where(eq(goals.id, id)).run();
    t.update(goalAsides).set({ deletedAt: now, dirty: 1, rev: sql`${goalAsides.rev} + 1` }).where(and(eq(goalAsides.goalId, id), isNull(goalAsides.deletedAt))).run();
  });
  notifyLedgerChange();
}

/** "Used it": the set-aside money was spent on what it was for, so progress starts again (a negative row). */
export async function usedGoalMoney(view: GoalView): Promise<void> {
  if (view.input.linked || view.input.progress <= 0) return;
  const db = await getDb();
  db.insert(goalAsides)
    .values({ id: Crypto.randomUUID(), goalId: view.goal.id, month: monthStart(), amountPaise: -view.input.progress, createdAt: new Date().toISOString(), dirty: 1 })
    .run();
  notifyLedgerChange();
}

/** Sets (or changes) this month's set-aside for a goal. Two phones write the same row. */
export async function setAside(goalId: string, amount: Paise): Promise<void> {
  const db = await getDb();
  const month = monthStart();
  const id = await derivedId(`goal-aside:${goalId}:${month}`);
  if (amount <= 0) {
    db.update(goalAsides).set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${goalAsides.rev} + 1` }).where(eq(goalAsides.id, id)).run();
  } else {
    const values = { id, goalId, month, amountPaise: amount, createdAt: new Date().toISOString(), deletedAt: null, dirty: 1 };
    db.insert(goalAsides)
      .values(values)
      .onConflictDoUpdate({ target: goalAsides.id, set: { amountPaise: amount, deletedAt: null, dirty: 1, rev: sql`${goalAsides.rev} + 1` } })
      .run();
  }
  notifyLedgerChange();
}

/** This month's plan from the goals and what is safe to spend now. */
export async function planFor(safeNow: Paise): Promise<{ plan: PaydayPlan; goals: GoalView[] }> {
  const views = await listGoals();
  return { plan: paydayPlan(views.map((v) => v.input), safeNow, dateKey(new Date())), goals: views };
}

/** "Save plan": the amounts the user kept, for goals whose money stays in spending accounts. */
export async function savePlan(lines: readonly { goalId: string; amount: Paise; linked: boolean }[]): Promise<void> {
  for (const line of lines) if (!line.linked) await setAside(line.goalId, line.amount);
}

/**
 * BUD-7: the goals for a month review, as of the month's last day so the
 * facts stay the same from one look to the next (a saved write-up stays
 * valid). Whole units, for the AI write-up only.
 */
export async function goalFacts(month: MonthKey, currency: CurrencyCode): Promise<MonthReviewFacts['goals']> {
  const views = (await listGoals()).filter((v) => !v.input.paused && v.goal.currency === currency);
  const last = `${addMonths(month, 1)}-01`;
  const end = dateKey(new Date(new Date(`${last}T12:00:00`).getTime() - 86_400_000));
  return views.flatMap((v) => {
    const s = goalStatus({ ...v.input, asideThisMonth: false }, end);
    if (!s.due || s.reached) return [];
    const whole = (p: number) => wholeUnits(paise(p), currency);
    return [{ name: v.goal.name.slice(0, 40), target: whole(v.input.target), saved: whole(v.input.progress), behind: whole(s.behind), monthly: whole(s.monthly), due: s.due }];
  });
}

/** BUD-7 without AI: the month review's fixed line for each goal behind plan. */
export function behindLine(v: GoalView, money: (amount: number) => string, day: (date: string) => string): string | null {
  const s = v.status;
  if (v.input.paused || s.reached || s.behind <= 0 || !s.due) return null;
  return `${v.goal.name} is ${money(s.behind)} behind. ${money(s.monthly)} a month gets it there by ${day(s.due)}.`;
}
