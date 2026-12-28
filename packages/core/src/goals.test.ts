import { describe, expect, it } from 'vitest';
import { goalDue, goalStatus, isPaydayCredit, monthsBetween, paydayPlan, type GoalInput } from './goals';
import { paise } from './money';

const r = (rupees: number) => paise(rupees * 100);
const goal = (more: Partial<GoalInput>): GoalInput => ({
  id: 'g1',
  name: 'Goa trip',
  kind: 'goal',
  target: r(40_000),
  dueOn: '2027-03-15',
  dueMonth: null,
  dueDay: null,
  linked: false,
  progress: r(0),
  asideThisMonth: false,
  paused: false,
  createdOn: '2026-12-01',
  ...more,
});

describe('goals (BUD-7, decision 0064)', () => {
  it('finds a yearly cost’s next due date', () => {
    const car = { kind: 'yearly' as const, dueOn: null, dueMonth: 8, dueDay: 10 };
    expect(goalDue(car, '2026-12-28')).toBe('2027-08-10');
    expect(goalDue(car, '2027-08-10')).toBe('2027-08-10');
    expect(goalDue({ ...car, dueMonth: 2, dueDay: 31 }, '2027-01-05')).toBe('2027-02-28');
  });

  it('counts months between dates by calendar month', () => {
    expect(monthsBetween('2026-12-28', '2027-03-15')).toBe(3);
    expect(monthsBetween('2026-12-01', '2026-12-31')).toBe(0);
  });

  it('spreads what is left over the months to go, rounded up to the rupee', () => {
    expect(goalStatus(goal({}), '2026-12-28').monthly).toBe(r(10_000));
    expect(goalStatus(goal({ asideThisMonth: true, progress: r(10_000) }), '2026-12-28').monthly).toBe(r(10_000));
    expect(goalStatus(goal({ target: r(1_000), dueOn: '2027-02-01' }), '2026-12-28').monthly).toBe(r(334));
  });

  it('knows a reached, paused or overdue goal needs nothing', () => {
    expect(goalStatus(goal({ progress: r(40_000) }), '2026-12-28')).toMatchObject({ reached: true, monthly: 0 });
    expect(goalStatus(goal({ paused: true }), '2026-12-28').monthly).toBe(0);
    expect(goalStatus(goal({ dueOn: '2026-12-01' }), '2026-12-28')).toMatchObject({ overdue: true, monthly: 0 });
  });

  it('says how far behind an even path a goal is', () => {
    // Made 1 Dec, due 15 Mar: by 31 Jan about 61 of 104 days have gone.
    const s = goalStatus(goal({ progress: r(10_000) }), '2027-01-31');
    expect(s.behind).toBeGreaterThan(r(13_000));
    expect(goalStatus(goal({ progress: r(30_000) }), '2027-01-31').behind).toBe(0);
  });

  it('plans payday: goals by due date, safe to spend less what stays in spending money', () => {
    const plan = paydayPlan(
      [
        goal({}),
        goal({ id: 'g2', name: 'Car insurance', kind: 'yearly', target: r(18_000), dueOn: null, dueMonth: 8, dueDay: 10 }),
        goal({ id: 'g3', name: 'Emergency fund', linked: true, target: r(60_000), dueOn: '2027-12-31' }),
        goal({ id: 'g4', name: 'Done', asideThisMonth: true }),
      ],
      r(30_000),
      '2026-12-28',
    );
    expect(plan.lines.map((l) => [l.name, l.amount])).toEqual([
      ['Goa trip', r(10_000)],
      ['Car insurance', r(2_000)],
      ['Emergency fund', r(4_616)],
    ]);
    expect(plan.fromSpending).toBe(r(12_000));
    expect(plan.safeAfter).toBe(r(18_000));
    expect(paydayPlan([goal({})], r(5_000), '2026-12-28').safeAfter).toBe(0);
  });

  it('spots a credit like the usual income', () => {
    const income = { day: 1, amount: r(62_000) };
    expect(isPaydayCredit({ date: '2026-12-31', amount: r(62_000) }, income)).toBe(true);
    expect(isPaydayCredit({ date: '2027-01-03', amount: r(50_000) }, income)).toBe(true);
    expect(isPaydayCredit({ date: '2027-01-15', amount: r(62_000) }, income)).toBe(false);
    expect(isPaydayCredit({ date: '2027-01-01', amount: r(20_000) }, income)).toBe(false);
    expect(isPaydayCredit({ date: '2027-01-01', amount: r(62_000) }, null)).toBe(false);
  });
});
