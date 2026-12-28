import { describe, expect, it } from 'vitest';
import {
  affordVerdict,
  buildForecast,
  detectIncome,
  isAffordQuestion,
  incomeDue,
  nextIncomeDay,
  nextMonthStart,
  occurrencesBetween,
  purchaseItems,
  readAfford,
  type ForecastInput,
  type IncomeCredit,
} from './forecast';
import { paise } from './money';

const p = (rupees: number) => paise(rupees * 100);

describe('detectIncome', () => {
  const today = '2026-12-24';
  const salary = (date: string, rupees: number, payer = 'ACME TECH PVT LTD'): IncomeCredit => ({ date, amount: p(rupees), payer });

  it('finds a monthly salary from the same payer on about the same day', () => {
    const guess = detectIncome([salary('2026-10-01', 85000), salary('2026-11-01', 85000), salary('2026-12-01', 86500), salary('2026-12-10', 500, 'Gobal')], today);
    expect(guess).toMatchObject({ day: 1, amount: p(85000), months: 3 });
  });

  it('treats the 30th and the 1st as the same day', () => {
    const guess = detectIncome([salary('2026-09-30', 60000), salary('2026-11-02', 60000), salary('2026-11-30', 60000)], today);
    expect(guess?.day).toBe(31);
    expect(nextIncomeDay(today, guess!.day)).toBe('2026-12-31');
  });

  it('needs at least two months', () => {
    expect(detectIncome([salary('2026-12-01', 85000)], today)).toBeNull();
  });

  it('ignores credits of very different amounts or days', () => {
    expect(detectIncome([salary('2026-10-03', 1000, 'Asha'), salary('2026-11-20', 9000, 'Asha')], today)).toBeNull();
  });

  it('picks the larger of two regular incomes', () => {
    const guess = detectIncome(
      [salary('2026-11-05', 20000, 'Rent from flat'), salary('2026-12-05', 20000, 'Rent from flat'), salary('2026-11-01', 85000), salary('2026-12-01', 85000)],
      today,
    );
    expect(guess?.amount).toBe(p(85000));
  });
});

describe('incomeDue', () => {
  const salary = (date: string, rupees: number): IncomeCredit => ({ date, amount: p(rupees), payer: 'ACME' });

  it('waits for a salary that is a few days late', () => {
    expect(incomeDue('2027-01-03', 1, p(85000), [salary('2026-12-01', 85000)])).toEqual({ date: '2027-01-06', late: true });
  });

  it('goes to next month once the salary has come', () => {
    expect(incomeDue('2027-01-03', 1, p(85000), [salary('2027-01-02', 85000)])).toEqual({ date: '2027-02-01', late: false });
  });

  it('skips to the next one when the salary came early', () => {
    expect(incomeDue('2026-12-30', 1, p(85000), [salary('2026-12-30', 84000)])).toEqual({ date: '2027-02-01', late: false });
  });

  it('gives up waiting after the usual spread', () => {
    expect(incomeDue('2027-01-08', 1, p(85000), [])).toEqual({ date: '2027-02-01', late: false });
  });

  it('uses the calendar day without a usual amount', () => {
    expect(incomeDue('2027-01-03', 1, null, [])).toEqual({ date: '2027-02-01', late: false });
  });
});

describe('dates', () => {
  it('nextIncomeDay is after today and clamps to short months', () => {
    expect(nextIncomeDay('2026-12-24', 1)).toBe('2027-01-01');
    expect(nextIncomeDay('2026-12-24', 28)).toBe('2026-12-28');
    expect(nextIncomeDay('2026-12-28', 28)).toBe('2027-01-28');
    expect(nextIncomeDay('2027-02-10', 31)).toBe('2027-02-28');
  });

  it('nextMonthStart', () => {
    expect(nextMonthStart('2026-12-24')).toBe('2027-01-01');
  });

  it('occurrencesBetween counts an unpaid past due on the first day', () => {
    expect(occurrencesBetween({ nextDue: '2026-12-20', cadence: 'weekly', anchorDay: null }, '2026-12-24', '2027-01-08')).toEqual([
      '2026-12-24',
      '2026-12-27',
      '2027-01-03',
    ]);
    expect(occurrencesBetween({ nextDue: '2027-01-05', cadence: 'monthly', anchorDay: 5 }, '2026-12-24', '2027-01-01')).toEqual([]);
    expect(occurrencesBetween({ nextDue: '2026-12-28', cadence: 'monthly', anchorDay: 28 }, '2026-12-24', '2027-02-01')).toEqual(['2026-12-28', '2027-01-28']);
  });
});

describe('buildForecast', () => {
  const base: ForecastInput = {
    today: '2026-12-24',
    until: '2027-01-01',
    start: p(30000),
    items: [
      { date: '2026-12-28', amount: p(15000), title: 'Rent', kind: 'bill' },
      { date: '2026-12-30', amount: p(4000), title: 'Card bill', kind: 'card' },
    ],
    budgetLeft: p(8000),
    monthEnd: '2027-01-01',
    dailySpend: p(500),
  };

  it('takes away bills and the budget left, day by day', () => {
    const f = buildForecast(base);
    expect(f.days).toHaveLength(8);
    expect(f.bills).toBe(p(19000));
    expect(f.spend).toBe(p(8000));
    expect(f.days.at(-1)!.balance).toBe(p(3000));
    expect(f.safe).toBe(p(3000));
    expect(f.perDay).toBe(p(375));
    expect(f.shortOn).toBeNull();
  });

  it('keeps every paisa when the budget does not split evenly', () => {
    const f = buildForecast({ ...base, items: [], budgetLeft: paise(1001) });
    expect(f.spend).toBe(paise(1001));
  });

  it('uses usual daily spending with no budgets and past the month end', () => {
    const f = buildForecast({ ...base, until: '2027-01-03', budgetLeft: null, items: [] });
    expect(f.spend).toBe(p(500 * 10));
    const g = buildForecast({ ...base, until: '2027-01-03', items: [] });
    expect(g.spend).toBe(p(8000 + 2 * 500));
  });

  it('says when the money runs out, and safe is then 0', () => {
    const f = buildForecast({ ...base, start: p(10000) });
    expect(f.shortOn).toBe('2026-12-28');
    expect(f.safe).toBe(0);
  });

  it('safe is the lowest point, not the end, when income comes in between', () => {
    const f = buildForecast({ ...base, items: [...base.items, { date: '2026-12-31', amount: p(5000), title: 'Refund', kind: 'income' }] });
    expect(f.days.at(-1)!.balance).toBe(p(8000));
    expect(f.safe).toBe(p(4000)); // the 30th, before the refund
  });

  it('a bill already overdue counts today', () => {
    const f = buildForecast({ ...base, items: [{ date: '2026-12-20', amount: p(1000), title: 'Old', kind: 'bill' }] });
    expect(f.days[0]!.items).toHaveLength(1);
  });
});

describe('Can I afford it?', () => {
  const input: ForecastInput = {
    today: '2026-12-24',
    until: '2027-01-01',
    start: p(30000),
    items: [],
    budgetLeft: null,
    monthEnd: '2027-01-01',
    dailySpend: p(500),
  };

  it('splits a purchase into monthly parts that add up', () => {
    const items = purchaseItems({ amount: paise(2400001), date: '2026-12-26', parts: 3, title: 'Phone' });
    expect(items.map((i) => i.date)).toEqual(['2026-12-26', '2027-01-26', '2027-02-26']);
    expect(items.reduce((s, i) => s + i.amount, 0)).toBe(2400001);
    expect(items[2]!.title).toBe('Phone, part 3 of 3');
  });

  it('a card purchase leaves on the bill day', () => {
    expect(purchaseItems({ amount: p(100), date: '2026-12-26', parts: 1, paidOn: '2027-01-15' })[0]!.date).toBe('2027-01-15');
  });

  it('comfortable, tight and short', () => {
    const verdict = (rupees: number) => affordVerdict(buildForecast({ ...input, items: purchaseItems({ amount: p(rupees), date: '2026-12-26', parts: 1 }) }), input.dailySpend);
    expect(verdict(10000)).toEqual({ kind: 'comfortable', left: p(16000) });
    expect(verdict(23000).kind).toBe('tight');
    expect(verdict(30000)).toEqual({ kind: 'short', on: '2026-12-26', by: p(4000) });
  });
});

describe('readAfford', () => {
  const today = '2026-12-24'; // a Thursday

  it('spots afford questions', () => {
    expect(isAffordQuestion('Can I afford a 24k phone next week?')).toBe(true);
    expect(isAffordQuestion('can i buy a laptop')).toBe(true);
    expect(isAffordQuestion('How much on Swiggy since Diwali')).toBe(false);
  });

  it('reads amount, date and what', () => {
    expect(readAfford('Can I afford a 24k phone next week?', today)).toMatchObject({ amountText: '24000', date: '2026-12-31', parts: null, card: false, what: 'phone', unread: false });
  });

  it('reads monthly parts without taking them as the amount', () => {
    expect(readAfford('afford 60000 laptop in 6 parts', today)).toMatchObject({ amountText: '60000', parts: 6 });
    expect(readAfford('can i afford a tv for 45,000 on a 6 month emi', today)).toMatchObject({ amountText: '45000', parts: 6, what: 'tv' });
    expect(readAfford('can i buy 3 emis 9000 fridge', today)).toMatchObject({ amountText: '9000', parts: 3 });
  });

  it('reads the dates the phone knows', () => {
    expect(readAfford('afford 5000 tomorrow', today).date).toBe('2026-12-25');
    expect(readAfford('afford 5000 in 10 days', today).date).toBe('2027-01-03');
    expect(readAfford('afford 5000 next month', today).date).toBe('2027-01-01');
    expect(readAfford('afford 5000 on friday', today).date).toBe('2026-12-25');
    expect(readAfford('afford 5000 on thursday', today).date).toBe('2026-12-31');
    expect(readAfford('afford 5000 on the 5th', today).date).toBe('2027-01-05');
    expect(readAfford('afford 5000 on 28th', today).date).toBe('2026-12-28');
    expect(readAfford('afford 5000 on 14 feb', today).date).toBe('2027-02-14');
    expect(readAfford('afford a 30000 trip in march', today).date).toBe('2027-03-01');
  });

  it('notices a card, and leaves what it cannot read for AI', () => {
    expect(readAfford('afford 5000 on my credit card', today).card).toBe(true);
    expect(readAfford('can I afford a new phone around pongal', today)).toMatchObject({ amountText: null, unread: true });
  });
});
