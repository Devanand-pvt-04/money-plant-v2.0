import { describe, expect, it } from 'vitest';
import { paise } from './money';
import { findOneOffs, overspends, reviewChanges, reviewOpensAt, reviewSuggestions, reviewWindowOpen, spendingHabits, stillIgnored, wholeUnits, type ReviewLine, type ReviewSnapshot } from './review';

const r = (rupees: number) => paise(rupees * 100);
const line = (over: Partial<ReviewLine> & { categoryId: string }): ReviewLine => ({
  spent: r(0),
  limit: null,
  previous: [r(0), r(0), r(0)],
  canStart: false,
  ...over,
});

describe('overspends', () => {
  it('lists budgets that went over, largest first, with the usual spend', () => {
    const result = overspends([
      line({ categoryId: 'food', spent: r(6400), limit: r(4000), previous: [r(3000), r(4000), r(5000)] }),
      line({ categoryId: 'travel', spent: r(5500), limit: r(5000) }),
      line({ categoryId: 'rent', spent: r(12500), limit: r(12500) }),
      line({ categoryId: 'misc', spent: r(900) }),
    ]);
    expect(result).toEqual([
      { categoryId: 'food', spent: r(6400), limit: r(4000), over: r(2400), average: r(4000) },
      { categoryId: 'travel', spent: r(5500), limit: r(5000), over: r(500), average: r(0) },
    ]);
  });
});

describe('reviewSuggestions', () => {
  it('raises a budget overspent in 2 of the last 3 months to the middle month, to the nearest ₹100', () => {
    const [s] = reviewSuggestions([line({ categoryId: 'food', limit: r(4000), spent: r(5230), previous: [r(9000), r(3810), r(4620)] })]);
    // The middle of 3,810, 4,620 and 5,230 is 4,620: ₹4,600. The oldest month is not used.
    expect(s).toEqual({
      categoryId: 'food',
      kind: 'raise',
      current: r(4000),
      suggested: r(4600),
      lean: r(3800),
      roomy: r(5200),
      months: [r(3810), r(4620), r(5230)],
      oneOffs: [],
    });
  });

  it('leaves one-offs out of the amount and names them', () => {
    const oneOff = { transactionId: 't', place: 'Croma', amount: r(4999), occurredAt: '2026-10-12T10:00:00Z', monthIndex: 1 };
    const [s] = reviewSuggestions([line({ categoryId: 'gadgets', limit: r(2500), spent: r(3000), previous: [r(0), r(2800), r(7700)], oneOffs: [oneOff] })]);
    // Without it: 2,800, 2,701 and 3,000, so the middle is 2,800.
    expect(s!.suggested).toBe(r(2800));
    expect(s!.months).toEqual([r(2800), r(7700), r(3000)]);
    expect(s!.oneOffs).toEqual([oneOff]);
  });

  it('compares against the every-month budget, not one shrunk by an earlier overspend (BUD-5)', () => {
    // ₹10,000 a month, ₹3,000 of it taken off for last month's overspend: spending ₹8,500 is under budget, not a reason to "raise" to ₹8,500.
    const shrunk = line({ categoryId: 'food', limit: r(7000), everyMonth: r(10000), spent: r(8500), previous: [r(0), r(8200), r(8600)] });
    expect(reviewSuggestions([shrunk])).toEqual([]);
    // Without the every-month amount it would have lowered the budget by "raising" it.
    expect(reviewSuggestions([{ ...shrunk, everyMonth: undefined }])[0]).toMatchObject({ kind: 'raise', current: r(7000), suggested: r(8500) });
  });

  it('leaves a budget alone when only one month went over', () => {
    expect(reviewSuggestions([line({ categoryId: 'food', limit: r(4000), spent: r(5200), previous: [r(0), r(3000), r(3900)] })])).toEqual([]);
  });

  it('lowers a budget that stayed well under in every month', () => {
    const [s] = reviewSuggestions([line({ categoryId: 'fun', limit: r(5000), spent: r(1200), previous: [r(0), r(2000), r(1500)] })]);
    expect([s!.kind, s!.suggested, s!.lean, s!.roomy]).toEqual(['lower', r(1500), r(1200), r(2000)]);
  });

  it('offers budgets only to categories that can start one and spend enough, largest 3', () => {
    const result = reviewSuggestions([
      line({ categoryId: 'a', canStart: true, spent: r(3000), previous: [r(0), r(3000), r(3000)] }),
      line({ categoryId: 'b', canStart: true, spent: r(9000), previous: [r(0), r(9000), r(9000)] }),
      line({ categoryId: 'c', canStart: true, spent: r(6000), previous: [r(0), r(6000), r(6000)] }),
      line({ categoryId: 'd', canStart: true, spent: r(4000), previous: [r(0), r(4000), r(4000)] }),
      line({ categoryId: 'small', canStart: true, spent: r(600), previous: [r(0), r(600), r(600)] }),
      line({ categoryId: 'child', canStart: false, spent: r(8000), previous: [r(0), r(8000), r(8000)] }),
    ]);
    expect(result.map((s) => [s.categoryId, s.kind, s.suggested])).toEqual([
      ['b', 'start', r(9000)],
      ['c', 'start', r(6000)],
      ['d', 'start', r(4000)],
    ]);
  });

  it('puts raises before lowers before new budgets', () => {
    const result = reviewSuggestions([
      line({ categoryId: 'new', canStart: true, spent: r(3000), previous: [r(0), r(3000), r(3000)] }),
      line({ categoryId: 'low', limit: r(5000), spent: r(1000), previous: [r(0), r(1000), r(1000)] }),
      line({ categoryId: 'high', limit: r(1000), spent: r(2000), previous: [r(0), r(2000), r(2000)] }),
    ]);
    expect(result.map((s) => s.kind)).toEqual(['raise', 'lower', 'start']);
  });

  it('suggests nothing for a month with no spending', () => {
    expect(reviewSuggestions([line({ categoryId: 'x', limit: r(1000) })])).toEqual([]);
  });
});

describe('findOneOffs', () => {
  const e = (id: string, place: string, rupees: number, monthIndex = 0) => ({ transactionId: id, place, amount: r(rupees), occurredAt: '2026-10-01T10:00:00Z', monthIndex });
  it('finds a large entry whose place never comes close again', () => {
    const entries = [e('1', 'Amazon', 400), e('2', 'Amazon', 650), e('3', 'Myntra', 900), e('4', 'Croma', 4999, 1), e('5', 'Amazon', 500, 2), e('6', 'Myntra', 700, 2)];
    expect(findOneOffs(entries).map((o) => o.transactionId)).toEqual(['4']);
  });

  it('keeps a large entry that repeats, and needs 5 entries', () => {
    expect(findOneOffs([e('1', 'Rent', 100), e('2', 'Rent', 100), e('3', 'x', 100), e('4', 'Landlord', 9000), e('5', 'Landlord', 9000, 1)])).toEqual([]);
    expect(findOneOffs([e('1', 'a', 100), e('2', 'b', 100), e('3', 'Croma', 5000)])).toEqual([]);
  });

  it('ignores entries under the minimum', () => {
    expect(findOneOffs([e('1', 'a', 100), e('2', 'b', 120), e('3', 'c', 90), e('4', 'd', 110), e('5', 'Dinner', 1200)])).toEqual([]);
  });
});

describe('stillIgnored', () => {
  it('stays under Ignored in its own month and hides later unless the amount moved by more than 10%', () => {
    expect(stillIgnored({ amount: r(9200), month: '2026-11' }, { suggested: r(9900) }, '2026-11')).toBe('here');
    expect(stillIgnored({ amount: r(9200), month: '2026-11' }, { suggested: r(9900) }, '2026-12')).toBe('hidden');
    expect(stillIgnored({ amount: r(9200), month: '2026-11' }, { suggested: r(10200) }, '2026-12')).toBe('ask');
    expect(stillIgnored({ amount: r(9200), month: null }, { suggested: r(9200) }, '2026-12')).toBe('hidden');
  });
});

describe('spendingHabits', () => {
  // 2026-11-07 and 08 are a Saturday and a Sunday.
  const days = ['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-20'];
  const i = (date: string, rupees: number, place = 'Swiggy', hour = 13) => ({ date, amount: r(rupees), place, hour });
  const habits = spendingHabits([i('2026-11-06', 200), i('2026-11-07', 3000, 'Myntra'), i('2026-11-08', 250, 'Swiggy', 23), i('2026-11-20', 600, 'Zepto'), i('2026-10-30', 999)], days);

  it('compares weekend days with weekdays', () => {
    expect(habits.weekdayDaily).toBe(paise(26_667));
    expect(habits.weekendDaily).toBe(r(1625));
    expect(habits.weekendTimes).toBe(6.1);
  });

  it('counts small and late payments, no-spend days and the busiest day', () => {
    expect(habits.small).toEqual({ under: r(300), count: 2, amount: r(450), percent: 11 });
    expect(habits.lateNight).toEqual({ count: 1, amount: r(250), percent: 6 });
    expect(habits.noSpendDays).toBe(1);
    expect(habits.busiestDay).toEqual({ date: '2026-11-07', amount: r(3000) });
    expect(habits.busiestWeekday).toEqual({ day: 'Saturday', amount: r(3000) });
    expect(habits.firstHalf.percent).toBe(85);
    expect(habits.topPlaces[0]).toEqual({ place: 'Myntra', amount: r(3000), count: 1 });
    expect(habits.entries).toBe(4);
  });
});

describe('wholeUnits', () => {
  it('rounds paise to whole rupees for the AI facts, half away from zero', () => {
    expect(wholeUnits(paise(1_234_550), 'INR')).toBe(12_346);
    expect(wholeUnits(paise(-1_234_550), 'INR')).toBe(-12_346);
    expect(wholeUnits(paise(49), 'INR')).toBe(0);
  });

  it('uses each currency\'s own decimals', () => {
    expect(wholeUnits(paise(1_250), 'USD')).toBe(13);
    expect(wholeUnits(paise(3_499), 'KWD')).toBe(3);
    expect(wholeUnits(paise(3_500), 'KWD')).toBe(4);
    expect(wholeUnits(paise(2_500), 'JPY')).toBe(2_500);
  });
});

describe('reviewOpensAt', () => {
  it('opens at 12 am on the last day of the month', () => {
    expect(reviewOpensAt('2026-11')).toEqual(new Date(2026, 10, 30, 0, 0));
    expect(reviewOpensAt('2026-12')).toEqual(new Date(2026, 11, 31, 0, 0));
    expect(reviewOpensAt('2027-02')).toEqual(new Date(2027, 1, 28, 0, 0));
  });
});

describe('reviewWindowOpen', () => {
  it('is open all of the last day, not the day before', () => {
    expect(reviewWindowOpen('2026-11', new Date(2026, 10, 30, 0, 5))).toBe(true);
    expect(reviewWindowOpen('2026-11', new Date(2026, 10, 30, 18, 0))).toBe(true);
    expect(reviewWindowOpen('2026-11', new Date(2026, 10, 29, 23, 59))).toBe(false);
  });

  it('is open for any month that has ended', () => {
    expect(reviewWindowOpen('2026-10', new Date(2026, 10, 30, 12, 0))).toBe(true);
  });
});

describe('reviewChanges', () => {
  const base: ReviewSnapshot = {
    at: '2026-12-31T17:10:00.000Z',
    spent: 38_420_00,
    income: 90_000_00,
    categories: { food: 10_540_00, travel: 3_800_00 },
    carries: { food: -540_00, travel: 1_200_00, shop: null },
    entries: {
      a: { amount: 899_00, categoryId: 'shopping', place: 'Amazon' },
      b: { amount: 120_00, categoryId: 'food', place: 'Cafe' },
      c: { amount: 50_00, categoryId: 'food', place: 'Tea' },
    },
  };

  it('is null when nothing changed', () => {
    expect(reviewChanges(base, { ...base, at: '2027-01-02T04:00:00.000Z' })).toBeNull();
  });

  it('lists new, changed, moved and removed entries, and moved totals and carries', () => {
    const after: ReviewSnapshot = {
      at: '2027-01-02T04:00:00.000Z',
      spent: 38_970_00,
      income: 90_000_00,
      categories: { food: 10_880_00, travel: 3_800_00, household: 899_00 },
      carries: { food: -880_00, travel: 1_200_00, shop: 300_00 },
      entries: {
        a: { amount: 899_00, categoryId: 'household', place: 'Amazon' },
        b: { amount: 140_00, categoryId: 'food', place: 'Cafe' },
        d: { amount: 340_00, categoryId: 'food', place: 'Swiggy' },
      },
    };
    const changes = reviewChanges(base, after)!;
    expect(changes.since).toBe(base.at);
    expect(changes.spent).toEqual({ was: 38_420_00, now: 38_970_00 });
    expect(changes.income).toBeNull();
    expect(changes.categories).toEqual({ food: { was: 10_540_00, now: 10_880_00 }, household: { was: 0, now: 899_00 } });
    // shop was answered by the user since, so it isn't pointed out.
    expect(changes.carries).toEqual({ food: { was: -540_00, now: -880_00 } });
    expect(changes.entries.map((e) => [e.kind, e.id])).toEqual([
      ['new', 'd'],
      ['amount', 'b'],
      ['moved', 'a'],
      ['removed', 'c'],
    ]);
  });
});
