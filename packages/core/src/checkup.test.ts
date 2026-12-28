import { describe, expect, it } from 'vitest';
import { linearPoints, moneyCheckup, scoreWord, type CheckupFacts } from './checkup';

const NONE: CheckupFacts = {
  liquid: null,
  monthlySpend: null,
  monthlyIncome: null,
  cards: null,
  monthlyDebt: null,
  insurance: { health: null, term: null },
  budgets: null,
};

const FULL: CheckupFacts = {
  liquid: 30_00_000_00,
  monthlySpend: 40_000_00,
  monthlyIncome: 1_00_000_00,
  cards: { owed: 20_000_00, limit: 2_00_000_00 },
  monthlyDebt: 10_000_00,
  insurance: { health: true, term: true },
  budgets: { kept: 5, total: 5 },
};

describe('money check-up (NW-8, decision 0064)', () => {
  it('draws points on a straight line either way round', () => {
    expect(linearPoints(3, 6, 0)).toBe(50);
    expect(linearPoints(9, 6, 0)).toBe(100);
    expect(linearPoints(0.6, 0.3, 0.9)).toBe(50);
    expect(linearPoints(0.1, 0.3, 0.9)).toBe(100);
    expect(linearPoints(0.95, 0.3, 0.9)).toBe(0);
  });

  it('gives no score until three checks have data', () => {
    const two = moneyCheckup({ ...NONE, insurance: { health: true, term: true }, budgets: { kept: 1, total: 2 } });
    expect(two.score).toBeNull();
    expect(two.checks.filter((c) => c.points !== null)).toHaveLength(2);
    const three = moneyCheckup({ ...NONE, insurance: { health: true, term: true }, budgets: { kept: 1, total: 2 }, liquid: 60_000_00, monthlySpend: 20_000_00 });
    expect(three.score).toBe(Math.round((100 + 50 + 50) / 3));
  });

  it('scores full marks when every aim is met, with nothing to fix', () => {
    const c = moneyCheckup(FULL);
    expect(c.score).toBe(100);
    expect(c.fixFirst).toBeNull();
    expect(scoreWord(100)).toBe('Strong');
  });

  it('picks the lowest check as fix first', () => {
    const c = moneyCheckup({ ...FULL, liquid: 40_000_00, cards: { owed: 1_50_000_00, limit: 2_00_000_00 } });
    const emergency = c.checks.find((k) => k.key === 'emergency')!;
    expect(emergency.shown).toBe('1 month');
    expect(emergency.points).toBe(17);
    expect(c.checks.find((k) => k.key === 'cards')!.points).toBe(25);
    expect(c.fixFirst?.key).toBe('emergency');
  });

  it('works out the savings rate and debt share against income', () => {
    const c = moneyCheckup({ ...FULL, monthlySpend: 90_000_00, monthlyDebt: 45_000_00 });
    expect(c.checks.find((k) => k.key === 'savings')).toMatchObject({ shown: '10%', points: 50 });
    expect(c.checks.find((k) => k.key === 'debt')).toMatchObject({ shown: '45%', points: 50 });
    const loss = moneyCheckup({ ...FULL, monthlySpend: 1_20_000_00 });
    expect(loss.checks.find((k) => k.key === 'savings')).toMatchObject({ shown: '-20%', points: 0 });
  });

  it('counts insurance answers given, and asks for the other', () => {
    const one = moneyCheckup({ ...FULL, insurance: { health: true, term: null } }).checks.find((k) => k.key === 'insurance')!;
    expect(one).toMatchObject({ points: 100, shown: '1 of 1 answered', step: 'Answer the other question too.' });
    const half = moneyCheckup({ ...FULL, insurance: { health: false, term: true } }).checks.find((k) => k.key === 'insurance')!;
    expect(half.points).toBe(50);
    expect(half.step).toMatch(/health cover/);
  });

  it('leaves out a card without a limit and income-less checks', () => {
    const c = moneyCheckup({ ...FULL, cards: { owed: 5_000_00, limit: 0 }, monthlyIncome: null });
    expect(c.checks.find((k) => k.key === 'cards')!.points).toBeNull();
    expect(c.checks.find((k) => k.key === 'savings')!.points).toBeNull();
    expect(c.checks.find((k) => k.key === 'debt')!.points).toBeNull();
    expect(c.score).toBe(100);
  });
});
