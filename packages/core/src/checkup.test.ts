import { describe, expect, it } from 'vitest';
import {
  billsCovered,
  debtCheck,
  essentialByDefault,
  growingCheck,
  isEssential,
  moneyCheckup,
  monthlyFor,
  safetyNet,
  spendingCheck,
  type CheckupFacts,
} from './checkup';

const TODAY = '2026-12-31';

const FACTS: CheckupFacts = {
  bills: { money: 65_000_00, items: [{ date: '2027-01-05', amount: 18_000_00, title: 'Rent' }] },
  safety: { essentialMonthly: 38_400_00, fullMonthly: 52_000_00, months: 6, counted: 1_98_000_00, dueThisMonth: 26_500_00, otherAsides: 30_000_00, monthly: 7_500_00, today: TODAY },
  debt: { cards: [{ id: 'c', name: 'Card', owed: 6_000_00, limit: 1_00_000_00, nextStatement: '2027-01-12', overdue: false, charges: 0 }], loans: [], monthlyIncome: 80_000_00, owedToYou: [], today: TODAY },
  spending: { budgets: [], subscriptions: { count: 0, yearly: 0 }, priceRises: 0, charges: 0 },
  growing: { months: [{ month: '2026-11-01', income: 80_000_00, spent: 60_000_00, invested: 6_000_00 }], goalsBehind: [], missed: [], aboveNet: 0, buffer: 0, depositRateBp: null },
  trust: { filedShare: 0.96, pending: 4, quiet: [] },
};

describe('essentials (NW-8, decision 0065)', () => {
  it('counts the standard essential keys and their sub-categories', () => {
    expect(essentialByDefault('housing')).toBe(true);
    expect(essentialByDefault('housing.rent')).toBe(true);
    expect(essentialByDefault('food.groceries')).toBe(true);
    expect(essentialByDefault('food')).toBe(false);
    expect(essentialByDefault('food.delivery')).toBe(false);
    expect(essentialByDefault('travel')).toBe(false);
    expect(essentialByDefault(null)).toBe(false);
  });

  it("lets the user's tick win, on the category or its parent", () => {
    const none = { in: [], out: [] };
    const food = { id: 'f', key: 'food' };
    const delivery = { id: 'd', key: 'food.delivery', parentId: 'f' };
    expect(isEssential(delivery, food, none)).toBe(false);
    expect(isEssential(delivery, food, { in: ['f'], out: [] })).toBe(true);
    expect(isEssential(delivery, food, { in: ['f'], out: ['d'] })).toBe(false);
    const rent = { id: 'r', key: 'housing', parentId: null };
    expect(isEssential(rent, null, none)).toBe(true);
    expect(isEssential(rent, null, { in: [], out: ['r'] })).toBe(false);
    // A renamed category without a key under an essential parent counts too.
    expect(isEssential({ id: 'x', key: null, parentId: 'r' }, rent, none)).toBe(true);
  });
});

describe('bills covered', () => {
  it('finds the first bill the money does not stretch to', () => {
    const items = [
      { date: '2027-01-10', amount: 30_000, title: 'B' },
      { date: '2027-01-02', amount: 50_000, title: 'A' },
      { date: '2027-01-20', amount: 10_000, title: 'C' },
    ];
    expect(billsCovered({ money: 90_000, items })).toMatchObject({ due: 90_000, shortOn: null, done: true });
    expect(billsCovered({ money: 70_000, items })).toMatchObject({ shortOn: '2027-01-10', done: false });
  });
});

describe('safety net', () => {
  it('works out target, ready money, gap and the month it closes', () => {
    const s = safetyNet(FACTS.safety)!;
    expect(s.target).toBe(2_30_400_00);
    expect(s.ready).toBe(1_41_500_00);
    expect(s.gap).toBe(88_900_00);
    expect(s.monthsOnEssentials).toBeCloseTo(3.68, 2);
    expect(s.monthsOnFull).toBeCloseTo(2.72, 2);
    expect(s.monthsToGo).toBe(12);
    expect(s.by).toBe('2027-12-01');
    expect(s.done).toBe(false);
  });

  it('is done once ready money reaches the target, and has no date without a monthly amount', () => {
    expect(safetyNet({ ...FACTS.safety, counted: 5_00_000_00 })).toMatchObject({ gap: 0, done: true, monthsToGo: 0 });
    expect(safetyNet({ ...FACTS.safety, monthly: null })).toMatchObject({ monthsToGo: null, by: null });
    expect(safetyNet({ ...FACTS.safety, essentialMonthly: null })).toBeNull();
  });

  it('rounds a monthly amount up to the whole unit', () => {
    expect(monthlyFor(88_900_00, 12)).toBe(7_409_00);
    expect(monthlyFor(1_000_01, 1)).toBe(1_001_00);
  });
});

describe('debt under control', () => {
  it('says what to pay before the statement to reach 30% use', () => {
    const d = debtCheck({ ...FACTS.debt, cards: [{ ...FACTS.debt.cards[0]!, owed: 45_000_00 }] });
    expect(d.cards[0]).toMatchObject({ payDown: 15_000_00, ok: false });
    expect(d.done).toBe(false);
  });

  it('counts a loan share of income and when each loan ends', () => {
    const d = debtCheck({ ...FACTS.debt, loans: [{ id: 'l', name: 'Car loan', owed: 2_00_000_00, monthly: 30_000_00 }] });
    expect(d.loans[0]!.monthsLeft).toBe(7);
    expect(d.debtShare).toBeCloseTo(0.375);
    expect(d.done).toBe(false);
  });

  it('lists only friends quiet for more than 60 days', () => {
    const d = debtCheck({
      ...FACTS.debt,
      owedToYou: [
        { personId: 'a', name: 'A', amount: 3_400_00, since: '2026-10-01' },
        { personId: 'b', name: 'B', amount: 900_00, since: '2026-12-20' },
      ],
    });
    expect(d.owedToYou.map((o) => o.personId)).toEqual(['a']);
  });
});

describe('spending in plan', () => {
  it('finds budgets over two months running and their usual spend', () => {
    const s = spendingCheck({
      ...FACTS.spending,
      budgets: [
        { categoryId: 'food', name: 'Food', limit: 7_000_00, months: [{ spent: 9_100_00, limit: 7_000_00 }, { spent: 9_350_00, limit: 7_000_00 }, { spent: 9_000_00, limit: 7_000_00 }] },
        { categoryId: 'fun', name: 'Fun', limit: 5_000_00, months: [{ spent: 6_000_00, limit: 5_000_00 }, { spent: 1_000_00, limit: 5_000_00 }] },
        { categoryId: 'gym', name: 'Gym', limit: 4_000_00, months: [{ spent: 1_000_00, limit: 4_000_00 }, { spent: 500_00, limit: 4_000_00 }] },
      ],
    });
    expect(s.overAgain.map((b) => [b.categoryId, b.overRun, b.usual])).toEqual([['food', 3, 9_150_00]]);
    expect(s.farUnder.map((b) => b.categoryId)).toEqual(['gym']);
    expect(s.done).toBe(false);
  });

  it('asks for budgets when there are none', () => {
    expect(spendingCheck(FACTS.spending)).toMatchObject({ noBudgets: true, done: false });
  });
});

describe('growing', () => {
  it('works out the share kept and invested, and idle money above the net and a month', () => {
    const g = growingCheck({ ...FACTS.growing, aboveNet: 1_20_000_00, buffer: 52_000_00, depositRateBp: 710 });
    expect(g.keptShare).toBeCloseTo(0.25);
    expect(g.keptMonthly).toBe(20_000_00);
    expect(g.investedShare).toBeCloseTo(0.3);
    expect(g.idle).toBe(68_000_00);
    expect(g.idleEarns).toBe(4_828_00);
    expect(g.done).toBe(true);
  });
});

describe('the ladder', () => {
  it('puts the user on the first step not done, with its move first', () => {
    const c = moneyCheckup(FACTS);
    expect(c.states).toEqual({ bills: 'done', safety: 'todo', debt: 'done', spending: 'todo', growing: 'done' });
    expect(c.now).toBe('safety');
    expect(c.moves[0]).toEqual({ kind: 'safety', gap: 88_900_00, monthly: 7_500_00 });
    expect(c.moves.map((m) => m.kind)).toEqual(['safety', 'set_budgets']);
  });

  it('does not let a step without data block the ladder', () => {
    const c = moneyCheckup({ ...FACTS, bills: null, debt: { ...FACTS.debt, cards: [] } });
    expect(c.states.bills).toBe('nodata');
    expect(c.states.debt).toBe('nodata');
    expect(c.now).toBe('safety');
  });

  it('puts Review first when too little spending is filed, and keeps three moves', () => {
    const c = moneyCheckup({
      ...FACTS,
      trust: { filedShare: 0.7, pending: 12, quiet: [] },
      spending: { ...FACTS.spending, subscriptions: { count: 2, yearly: 4_788_00 } },
    });
    expect(c.trust.low).toBe(true);
    expect(c.moves.map((m) => m.kind)).toEqual(['review', 'safety', 'set_budgets']);
  });

  it('has no step when every step with data is done', () => {
    const c = moneyCheckup({
      ...FACTS,
      safety: { ...FACTS.safety, counted: 5_00_000_00 },
      spending: { ...FACTS.spending, budgets: [{ categoryId: 'f', name: 'Food', limit: 9_000_00, months: [{ spent: 8_000_00, limit: 9_000_00 }] }] },
    });
    expect(c.now).toBeNull();
    expect(c.moves).toEqual([]);
  });
});
