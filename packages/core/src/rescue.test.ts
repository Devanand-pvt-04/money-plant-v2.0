import { describe, expect, it } from 'vitest';
import { paise } from './money';
import { addCountedDays, complaintText, decisionBy, provisionalCreditBy, rescueClock, rescueRuleFor, suspectReasons, type SuspectEntry } from './rescue';
import { addDays } from './schedule';

describe('rescue rules (HOME-7, decision 0064)', () => {
  it('picks the rule by the debit date', () => {
    expect(rescueRuleFor('2026-12-31').window).toEqual({ days: 3, count: 'working' });
    expect(rescueRuleFor('2027-01-01').window).toEqual({ days: 5, count: 'calendar' });
  });

  it('counts working days Monday to Saturday, skipping Sundays', () => {
    // 2026-12-24 is a Thursday: Fri 25, Sat 26, (Sun 27), Mon 28.
    expect(addCountedDays('2026-12-24', 3, 'working')).toBe('2026-12-28');
    expect(addCountedDays('2026-12-24', 3, 'calendar')).toBe('2026-12-27');
  });

  it('gives the zero-liability deadline and days left', () => {
    expect(rescueClock('2026-12-28', '2026-12-28')).toMatchObject({ zeroBy: '2026-12-31', daysLeft: 3 });
    expect(rescueClock('2027-01-02', '2027-01-06')).toMatchObject({ zeroBy: '2027-01-07', daysLeft: 1 });
    expect(rescueClock('2027-01-02', '2027-01-09').daysLeft).toBe(-2);
  });

  it('gives provisional credit and decision dates by rule', () => {
    expect(provisionalCreditBy('2026-12-28', '2026-12-28', true)).toBe('2027-01-08');
    expect(provisionalCreditBy('2027-01-02', '2027-01-02', true)).toBe('2027-01-07');
    expect(provisionalCreditBy('2027-01-02', '2027-01-02', false)).toBe('2027-01-14');
    expect(decisionBy('2026-12-28', '2026-12-28', false)).toBe(addDays('2026-12-28', 90));
    expect(decisionBy('2027-01-02', '2027-01-02', true)).toBe(addDays('2027-01-02', 60));
    expect(decisionBy('2027-01-02', '2027-01-02', false)).toBe(addDays('2027-01-02', 45));
  });

  it('writes a complaint from parsed fields only', () => {
    const text = complaintText({ amount: '₹4,999.00', when: '28 Dec 2026, 2:14 am', payee: 'XYZ STORE', reference: '436512345678', account: 'Card ending 1234', name: null });
    expect(text).toContain('Amount: ₹4,999.00');
    expect(text).toContain('Reference: 436512345678');
    expect(text).toContain('From: Card ending 1234');
    expect(complaintText({ amount: '₹1', when: 'now', payee: null, reference: null, account: null, name: 'Deva' })).not.toContain('Paid to');
  });
});

describe('Was this you?', () => {
  let n = 0;
  const debit = (date: string, hour: number, rupees: number, more: Partial<SuspectEntry> = {}): SuspectEntry => ({
    id: `d${++n}`,
    at: `${date}T${String(hour).padStart(2, '0')}:00:00`,
    date,
    minuteOfDay: hour * 60,
    amount: paise(rupees * 100),
    accountId: 'card',
    accountCurrency: 'INR',
    currency: 'INR',
    payee: `shop${n}`,
    ...more,
  });
  const history = Array.from({ length: 20 }, (_, i) => debit(addDays('2026-12-27', -i - 1), 13, 300 + i * 10, { payee: `p${i % 5}` }));
  const none = { trustedPayees: new Set<string>(), nightYes: 0 };

  it('asks about a night debit from someone who never pays at night', () => {
    expect(suspectReasons(debit('2026-12-28', 2, 200, { payee: 'p1' }), history, none)).toEqual(['night']);
    expect(suspectReasons(debit('2026-12-28', 2, 200, { payee: 'p1' }), history, { ...none, nightYes: 2 })).toEqual([]);
    const owl = [...history, debit('2026-12-20', 1, 100, { payee: 'p1' })];
    expect(suspectReasons(debit('2026-12-28', 2, 200, { payee: 'p1' }), owl, none)).toEqual([]);
  });

  it('asks about a burst of debits to new payees', () => {
    const a = debit('2026-12-28', 14, 100, { at: '2026-12-28T14:00:00', payee: 'n1' });
    const b = debit('2026-12-28', 14, 100, { at: '2026-12-28T14:03:00', payee: 'n2' });
    const c = debit('2026-12-28', 14, 100, { at: '2026-12-28T14:06:00', payee: 'n3' });
    expect(suspectReasons(c, [...history, a, b], none)).toContain('burst');
    expect(suspectReasons(b, [...history, a], none)).not.toContain('burst');
  });

  it('asks about a first foreign charge and a big first payment', () => {
    expect(suspectReasons(debit('2026-12-28', 14, 100, { payee: 'p1', currency: 'USD' }), history, none)).toEqual(['new_currency']);
    expect(suspectReasons(debit('2026-12-28', 14, 5000, { payee: 'newbie' }), history, none)).toEqual(['big_first']);
    expect(suspectReasons(debit('2026-12-28', 14, 5000, { payee: 'p1' }), history, none)).toEqual([]);
  });

  it('never asks about a payee the user trusted', () => {
    expect(suspectReasons(debit('2026-12-28', 2, 5000, { payee: 'newbie' }), history, { trustedPayees: new Set(['newbie']), nightYes: 0 })).toEqual([]);
  });
});
