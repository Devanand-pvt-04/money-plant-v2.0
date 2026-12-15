import { describe, expect, it } from 'vitest';
import { paise } from './money';
import { firstWeekday, lagFromPurchase, learnNavLag, navFrom, navFromUnits, ordersTotal, sipDayFromDebits, sipDue, sipOrder, ORDER_STALE_DAYS } from './sip-order';
import { unitsBought } from './fund';
import { addDays } from './schedule';

// November 2026: the 13th is a Friday, 15th a Sunday, 16th a Monday.
describe('navFrom and firstWeekday', () => {
  it('gives the next business day for the default lag', () => {
    expect(firstWeekday(navFrom('2026-11-15', 1))).toBe('2026-11-16'); // Sunday -> Monday
    expect(firstWeekday(navFrom('2026-11-13', 1))).toBe('2026-11-16'); // Friday -> Monday
    expect(firstWeekday(navFrom('2026-11-16', 1))).toBe('2026-11-17'); // Monday -> Tuesday
  });

  it('gives the same day for lag 0, or Monday after a weekend', () => {
    expect(firstWeekday(navFrom('2026-11-16', 0))).toBe('2026-11-16');
    expect(firstWeekday(navFrom('2026-11-14', 0))).toBe('2026-11-16');
  });
});

describe('lagFromPurchase', () => {
  it('reads the lag from a weekday debit', () => {
    expect(lagFromPurchase('2026-11-16', '2026-11-16')).toBe(0);
    expect(lagFromPurchase('2026-11-16', '2026-11-17')).toBe(1);
    expect(lagFromPurchase('2026-11-13', '2026-11-16')).toBe(1);
  });

  it('learns nothing from a weekend debit or a holiday', () => {
    expect(lagFromPurchase('2026-11-15', '2026-11-16')).toBeNull();
    expect(lagFromPurchase('2026-11-16', '2026-11-18')).toBeNull();
  });
});

describe('learnNavLag', () => {
  it('pairs purchases with payments of the same amount before them and takes the majority', () => {
    const purchases = [
      { date: '2026-09-07' as const, amount: paise(500_000) },
      { date: '2026-10-06' as const, amount: paise(500_000) },
    ];
    const payments = [
      { on: '2026-09-07' as const, amount: paise(500_000) }, // Monday, same day
      { on: '2026-10-05' as const, amount: paise(500_000) }, // Monday, NAV Tuesday
      { on: '2026-10-05' as const, amount: paise(900_000) },
    ];
    // One vote each: a tie keeps the default.
    expect(learnNavLag(purchases, payments)).toBe(1);
    expect(learnNavLag(purchases.slice(0, 1), payments)).toBe(0);
  });

  it('is null when nothing pairs or only weekend debits pair', () => {
    expect(learnNavLag([{ date: '2026-11-16', amount: paise(500_000) }], [{ on: '2026-11-15', amount: paise(500_000) }])).toBeNull();
    expect(learnNavLag([{ date: '2026-11-16', amount: paise(500_000) }], [{ on: '2026-11-16', amount: paise(700_000) }])).toBeNull();
  });
});

describe('sipOrder', () => {
  const payment = { on: '2026-11-15' as const, amount: paise(500_000) };
  const statement = { navE4: 800_000, date: '2026-10-31' as const };
  const latest = { navE4: 1_000_000, date: '2026-11-13' as const };

  it('is in progress until the NAV is published', () => {
    expect(sipOrder(payment, 1, null, '2026-11-16', statement, latest)).toEqual({ ...payment, stage: 'in_progress', navDate: '2026-11-16', navE4: null, unitsE4: 0 });
  });

  it('is allotted at the published NAV, on the date it was published for', () => {
    // Monday was a holiday: Tuesday's NAV is the first after the debit.
    const order = sipOrder(payment, 1, { navE4: 1_000_000, date: '2026-11-17' }, '2026-11-18', statement, latest);
    expect(order).toMatchObject({ stage: 'allotted', navDate: '2026-11-17', navE4: 1_000_000, unitsE4: 500_000 });
  });

  it('falls back to the estimate when the NAV never arrives', () => {
    const order = sipOrder(payment, 1, null, addDays('2026-11-16', ORDER_STALE_DAYS + 1), statement, latest);
    expect(order).toMatchObject({ stage: 'estimated', navE4: 1_000_000 });
  });

  it('adds up units and pending money', () => {
    const orders = [
      sipOrder(payment, 1, null, '2026-11-16', statement, latest),
      sipOrder({ on: '2026-10-15', amount: paise(500_000) }, 1, { navE4: 1_000_000, date: '2026-10-16' }, '2026-11-16', statement, latest),
    ];
    expect(ordersTotal(orders)).toEqual({ unitsE4: 500_000, pending: 500_000 });
  });
});

describe('decision 0054: confirmed orders', () => {
  const pay = { id: 'tx-1', on: '2026-12-15' as const, amount: paise(500_000) };
  const statement = { navE4: 4_000_000, date: '2026-11-28' as const };
  const latest = { navE4: 4_100_000, date: '2026-12-18' as const };

  it('uses the units the user gave, with the NAV they work out to', () => {
    const order = sipOrder(pay, 1, null, '2026-12-18', statement, latest, { navDate: '2026-12-16', unitsE4: 123_410 });
    expect(order).toMatchObject({ id: 'tx-1', stage: 'confirmed', navDate: '2026-12-16', unitsE4: 123_410 });
    expect(order.navE4).toBe(navFromUnits(paise(500_000), 123_410));
    expect(ordersTotal([order])).toEqual({ unitsE4: 123_410, pending: 0 });
  });

  it('prices a NAV day the user gave at that day\'s NAV once it is in, and waits until then', () => {
    const waiting = sipOrder(pay, 1, null, '2026-12-17', statement, latest, { navDate: '2026-12-17', unitsE4: null });
    expect(waiting).toMatchObject({ stage: 'in_progress', navDate: '2026-12-17' });
    const nav = { navE4: 4_050_000, date: '2026-12-17' as const };
    const done = sipOrder(pay, 1, nav, '2026-12-18', statement, latest, { navDate: '2026-12-17', unitsE4: null });
    expect(done).toMatchObject({ stage: 'confirmed', navDate: '2026-12-17', navE4: 4_050_000, unitsE4: unitsBought(paise(500_000), 4_050_000) });
  });

  it('navFromUnits undoes unitsBought', () => {
    const units = unitsBought(paise(500_000), 4_051_234);
    expect(Math.abs(navFromUnits(paise(500_000), units) - 4_051_234)).toBeLessThan(50); // units are rounded to 4 places
  });
});

describe('decision 0054: sipDayFromDebits', () => {
  it('takes the debit day, not the NAV day', () => {
    const payments = [
      { on: '2026-11-15' as const, amount: paise(500_000) },
      { on: '2026-12-02' as const, amount: paise(100_000) },
    ];
    expect(sipDayFromDebits({ on: '2026-11-16', amount: paise(500_000) }, payments)).toBe(15);
  });

  it('gives null without a debit of that amount in the week before', () => {
    expect(sipDayFromDebits({ on: '2026-11-16', amount: paise(500_000) }, [{ on: '2026-11-01', amount: paise(500_000) }])).toBeNull();
    expect(sipDayFromDebits({ on: '2026-11-16', amount: paise(500_000) }, [{ on: '2026-11-15', amount: paise(300_000) }])).toBeNull();
  });
});

describe('decision 0054: sipDue', () => {
  const asOf = '2026-11-30';
  it('is due on the SIP day, not the day after', () => {
    expect(sipDue(15, '2026-12-14', [], asOf)).toEqual({ on: '2026-12-15', state: 'due' });
    expect(sipDue(15, '2026-12-15', [], asOf)).toEqual({ on: '2026-12-15', state: 'due' });
  });

  it('moves to next month once the debit is in, even a day late', () => {
    expect(sipDue(15, '2026-12-16', [{ on: '2026-12-16' }], asOf)).toEqual({ on: '2027-01-15', state: 'due' });
  });

  it('is late when no debit came a few days after the SIP day', () => {
    expect(sipDue(15, '2026-12-18', [], asOf)).toEqual({ on: '2026-12-15', state: 'due' });
    expect(sipDue(15, '2026-12-19', [], asOf)).toEqual({ on: '2026-12-15', state: 'late' });
  });

  it('leaves SIP days the statement covers alone, and keeps short months', () => {
    expect(sipDue(15, '2026-11-20', [], asOf)).toEqual({ on: '2026-12-15', state: 'due' });
    expect(sipDue(31, '2027-02-10', [{ on: '2027-01-31' }], asOf)).toEqual({ on: '2027-02-28', state: 'due' });
  });
});
