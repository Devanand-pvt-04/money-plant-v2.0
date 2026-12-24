import { describe, expect, it } from 'vitest';
import { dismissKey, findLeaks, homeLeaks, isFee, monthLeaks, quarterOf, type LeakEntry, type LeakRecurring } from './leaks';
import { paise } from './money';
import { addDays } from './schedule';

const p = (rupees: number) => paise(rupees * 100);
const today = '2026-12-24';
let n = 0;
const entry = (date: string, rupees: number, more: Partial<LeakEntry> = {}): LeakEntry => ({
  id: `e${++n}`,
  date,
  at: `${date}T10:00:00.000Z`,
  amount: p(rupees),
  direction: 'debit',
  transfer: false,
  accountId: 'hdfc',
  accountCurrency: 'INR',
  currency: 'INR',
  payee: `shop${n}`,
  payeeName: `Shop ${n}`,
  fee: false,
  categoryKey: null,
  ...more,
});
const none = new Set<string>();

describe('quarterOf', () => {
  it('names calendar quarters', () => {
    expect(quarterOf('2026-12-24')).toEqual({ name: '2026-Q4', start: '2026-10-01' });
    expect(quarterOf('2027-02-01')).toEqual({ name: '2027-Q1', start: '2027-01-01' });
  });
});

describe('price went up', () => {
  const netflix = (amounts: number[]): LeakRecurring => ({
    id: 'r1',
    name: 'Netflix',
    amount: p(amounts[0]!),
    cadence: 'monthly',
    subscription: false,
    payments: amounts.map((a, i) => ({ id: `n${i}`, date: addDays('2026-12-05', -30 * i), amount: p(a) })),
  });

  it('flags a rise over 5% on the usual', () => {
    const leaks = findLeaks({ today, entries: [], recurring: [netflix([649, 499, 499, 499])], dismissed: none });
    expect(leaks).toEqual([expect.objectContaining({ kind: 'price_up', before: p(499), now: p(649), entryIds: ['n0'] })]);
  });

  it('ignores small changes and too little history', () => {
    expect(findLeaks({ today, entries: [], recurring: [netflix([505, 499, 499, 499])], dismissed: none })).toEqual([]);
    expect(findLeaks({ today, entries: [], recurring: [netflix([649, 499, 499])], dismissed: none })).toEqual([]);
  });
});

describe('charged twice', () => {
  it('flags the same payee, amount and account within 10 minutes', () => {
    const a = entry('2026-12-20', 350, { payee: 'swiggy', payeeName: 'SWIGGY', at: '2026-12-20T13:00:00.000Z' });
    const b = entry('2026-12-20', 350, { payee: 'swiggy', payeeName: 'SWIGGY', at: '2026-12-20T13:02:00.000Z' });
    const leaks = findLeaks({ today, entries: [b, a], recurring: [], dismissed: none });
    expect(leaks).toEqual([expect.objectContaining({ kind: 'twice', payee: 'SWIGGY', entryIds: [a.id, b.id] })]);
  });

  it('not when far apart, on another account, or a different amount', () => {
    const a = entry('2026-12-20', 350, { payee: 'swiggy', at: '2026-12-20T13:00:00.000Z' });
    const later = entry('2026-12-20', 350, { payee: 'swiggy', at: '2026-12-20T13:30:00.000Z' });
    const other = entry('2026-12-20', 350, { payee: 'swiggy', at: '2026-12-20T13:01:00.000Z', accountId: 'icici' });
    const diff = entry('2026-12-20', 351, { payee: 'swiggy', at: '2026-12-20T13:01:00.000Z' });
    expect(findLeaks({ today, entries: [a, later, other, diff], recurring: [], dismissed: none })).toEqual([]);
  });
});

describe('bank charges', () => {
  it('sums this quarter from the SMS mark and fee categories', () => {
    const entries = [
      entry('2026-11-02', 59, { fee: true }),
      entry('2026-12-01', 500, { categoryKey: 'fees' }),
      entry('2026-09-30', 59, { fee: true }),
      entry('2026-12-02', 20, { fee: true, direction: 'credit' }),
    ];
    const [leak] = findLeaks({ today, entries, recurring: [], dismissed: none });
    expect(leak).toMatchObject({ kind: 'fees', quarter: '2026-Q4', total: p(559), count: 2, date: '2026-12-01' });
    expect(isFee({ fee: false, categoryKey: 'loans.card_charges', direction: 'debit' })).toBe(true);
  });
});

describe('still paying', () => {
  const gym: LeakRecurring = { id: 'g', name: 'Cult gym', amount: p(1500), cadence: 'monthly', subscription: true, payments: [{ id: 'g1', date: '2026-12-03', amount: p(1500) }] };

  it('shows a subscription with its yearly cost, dated the quarter start', () => {
    const leaks = findLeaks({ today, entries: [], recurring: [gym], dismissed: none });
    expect(leaks).toEqual([expect.objectContaining({ kind: 'still_paying', yearly: p(18000), date: '2026-10-01' })]);
    expect(homeLeaks(leaks, today)).toEqual([]);
    expect(homeLeaks(leaks, '2026-10-15')).toHaveLength(1);
  });

  it('"This is fine" hides it for good, in later quarters too', () => {
    const [leak] = findLeaks({ today, entries: [], recurring: [gym], dismissed: none });
    expect(findLeaks({ today: '2027-01-05', entries: [], recurring: [{ ...gym, payments: [{ id: 'g2', date: '2027-01-03', amount: p(1500) }] }], dismissed: new Set([dismissKey(leak!)]) })).toEqual([]);
  });

  it('skips a monthly subscription not paid lately, and non-subscriptions', () => {
    expect(findLeaks({ today, entries: [], recurring: [{ ...gym, payments: [{ id: 'old', date: '2026-08-01', amount: p(1500) }] }], dismissed: none })).toEqual([]);
    expect(findLeaks({ today, entries: [], recurring: [{ ...gym, subscription: false }], dismissed: none })).toEqual([]);
  });
});

describe('new currency', () => {
  it('flags the first charge in a foreign currency on an account, once', () => {
    const a = entry('2026-12-10', 2100, { currency: 'USD', payeeName: 'AWS', accountId: 'card' });
    const b = entry('2026-12-15', 2100, { currency: 'USD', payeeName: 'AWS', accountId: 'card' });
    const leaks = findLeaks({ today, entries: [a, b], recurring: [], dismissed: none });
    expect(leaks).toEqual([expect.objectContaining({ kind: 'new_currency', currency: 'USD', entryIds: [a.id] })]);
  });
});

describe('big first payment', () => {
  const history = Array.from({ length: 30 }, (_, i) => entry(addDays('2026-09-01', i * 3), 200 + i * 10, { payee: `p${i % 5}` }));

  it('flags a first payment to a new payee at the top of the usual range', () => {
    const big = entry('2026-12-20', 9000, { payee: 'newshop', payeeName: 'NEW SHOP' });
    const leaks = findLeaks({ today, entries: [...history, big], recurring: [], dismissed: none });
    expect(leaks).toEqual([expect.objectContaining({ kind: 'big_first', payee: 'NEW SHOP', amount: p(9000) })]);
  });

  it('not for a small one, or with too little history', () => {
    const small = entry('2026-12-20', 150, { payee: 'newshop' });
    expect(findLeaks({ today, entries: [...history, small], recurring: [], dismissed: none })).toEqual([]);
    const big = entry('2026-12-20', 9000, { payee: 'newshop' });
    expect(findLeaks({ today, entries: [...history.slice(25), big], recurring: [], dismissed: none })).toEqual([]);
  });
});

describe('order and filters', () => {
  it('newest first, Home keeps three from the last 30 days, a month keeps its own', () => {
    const entries = [
      entry('2026-12-01', 500, { categoryKey: 'fees' }),
      entry('2026-11-10', 300, { payee: 'x', at: '2026-11-10T10:00:00.000Z' }),
      entry('2026-11-10', 300, { payee: 'x', at: '2026-11-10T10:01:00.000Z' }),
    ];
    const leaks = findLeaks({ today, entries, recurring: [], dismissed: none });
    expect(leaks.map((l) => l.kind)).toEqual(['fees', 'twice']);
    expect(homeLeaks(leaks, today).map((l) => l.kind)).toEqual(['fees']);
    expect(monthLeaks(leaks, '2026-11').map((l) => l.kind)).toEqual(['twice']);
  });
});
