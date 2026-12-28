// BUD-7 (decision 0064): goals, yearly costs and the payday plan. Progress
// is a sum: a linked account's postings, or the goal's set-aside rows (a
// negative row records money used). Set-asides only label money; nothing
// moves. Plain maths on the phone; AI only words the month review.

import { paise, type Paise } from './money';
import { daysBetween, startOfDate, type DateKey } from './schedule';

export type GoalKind = 'goal' | 'yearly';

export interface GoalInput {
  id: string;
  name: string;
  kind: GoalKind;
  target: Paise;
  /** A goal's date. */
  dueOn: DateKey | null;
  /** A yearly cost's month (1 to 12) and day. */
  dueMonth: number | null;
  dueDay: number | null;
  /** Linked to an account: progress is its balance, and the plan says to move money there. */
  linked: boolean;
  progress: Paise;
  /** A set-aside row already exists for this month. */
  asideThisMonth: boolean;
  paused: boolean;
  /** When the goal was made, for "behind plan". */
  createdOn: DateKey;
}

const key = (y: number, m: number, d: number): DateKey => {
  const last = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

/** The day a goal is due: its date, or a yearly cost's next date on or after today. */
export function goalDue(g: Pick<GoalInput, 'kind' | 'dueOn' | 'dueMonth' | 'dueDay'>, today: DateKey): DateKey | null {
  if (g.kind === 'goal') return g.dueOn;
  if (!g.dueMonth) return null;
  const year = Number(today.slice(0, 4));
  const thisYear = key(year, g.dueMonth, g.dueDay ?? 1);
  return thisYear >= today ? thisYear : key(year + 1, g.dueMonth, g.dueDay ?? 1);
}

/** Whole months from `from`'s month to `to`'s month: December to March is 3. */
export function monthsBetween(from: DateKey, to: DateKey): number {
  const a = startOfDate(from);
  const b = startOfDate(to);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

const roundUpToRupee = (amount: number): number => Math.ceil(amount / 100) * 100;

export interface GoalStatus {
  due: DateKey | null;
  left: Paise;
  /** What to set aside each month from now, rounded up to the whole unit; 0 when reached or paused. */
  monthly: Paise;
  reached: boolean;
  /** A goal whose date has passed before it was reached: ask for a new date. */
  overdue: boolean;
  /** How far behind an even path from when it started (or from the last yearly payment) it is; 0 when on track. */
  behind: Paise;
}

export function goalStatus(g: GoalInput, today: DateKey): GoalStatus {
  const due = goalDue(g, today);
  const left = paise(Math.max(0, g.target - g.progress));
  const reached = left === 0;
  const overdue = !reached && due !== null && due < today;
  if (reached || g.paused || due === null || overdue) return { due, left, monthly: paise(0), reached, overdue, behind: paise(0) };
  // Months still to plan: this one too, unless it already has its set-aside.
  const months = Math.max(1, monthsBetween(today, due) + (g.asideThisMonth ? 0 : 1));
  const monthly = paise(roundUpToRupee(left / months));
  // An even path from when it started: the goal's creation, or a yearly cost's last due date if later.
  const lastDue = g.kind === 'yearly' ? key(Number(due.slice(0, 4)) - 1, g.dueMonth!, g.dueDay ?? 1) : g.createdOn;
  const start = lastDue > g.createdOn ? lastDue : g.createdOn;
  const total = Math.max(1, daysBetween(start, due));
  const gone = Math.max(0, Math.min(total, daysBetween(start, today)));
  const expected = Math.round((g.target * gone) / total);
  const behind = paise(Math.max(0, roundUpToRupee(expected - g.progress)));
  return { due, left, monthly, reached, overdue, behind };
}

export interface PlanLine {
  goalId: string;
  name: string;
  amount: Paise;
  linked: boolean;
}

export interface PaydayPlan {
  lines: PlanLine[];
  /** What the plan sets aside from spending money (goals not linked to an account). */
  fromSpending: Paise;
  /** Safe to spend once the plan is saved. */
  safeAfter: Paise;
}

/** BUD-7: this month's set-aside for each goal still needing one, and what is left safe to spend. */
export function paydayPlan(goals: readonly GoalInput[], safeNow: Paise, today: DateKey): PaydayPlan {
  const lines = goals
    .filter((g) => !g.paused && !g.asideThisMonth)
    .map((g) => ({ g, s: goalStatus(g, today) }))
    .filter(({ s }) => s.monthly > 0)
    .sort((a, b) => (a.s.due ?? '').localeCompare(b.s.due ?? ''))
    .map(({ g, s }) => ({ goalId: g.id, name: g.name, amount: s.monthly, linked: g.linked }));
  const fromSpending = paise(lines.filter((l) => !l.linked).reduce((sum, l) => sum + l.amount, 0));
  return { lines, fromSpending, safeAfter: paise(Math.max(0, safeNow - fromSpending)) };
}

/** A credit into spending money that looks like the usual income: about its amount, within 5 days of its day. */
export function isPaydayCredit(credit: { date: DateKey; amount: Paise }, income: { day: number; amount: Paise } | null): boolean {
  if (!income || income.amount <= 0 || credit.amount < income.amount * 0.7) return false;
  const day = Number(credit.date.slice(8, 10));
  const gap = Math.abs(day - income.day);
  return Math.min(gap, 31 - gap) <= 5;
}
