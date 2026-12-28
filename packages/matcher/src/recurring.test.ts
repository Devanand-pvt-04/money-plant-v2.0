import { describe, expect, it } from 'vitest';
import { paise } from '@money-plant/core';
import { normaliseMerchant } from '@money-plant/categoriser';
import { parsePreDebitText } from '@money-plant/parser';
import {
  applyPreDebit,
  debitOf,
  detectRecurring,
  dueState,
  linkPayment,
  occurrenceNear,
  paymentCandidates,
  settleRecurring,
  shortfall,
  unlinkPayment,
  type Debit,
  type RecurringPayment,
} from './recurring';
import type { LedgerTransaction } from './types';

/** Local noon on a date, so the local day is the same in any test time zone. */
const at = (date: string) => new Date(`${date}T12:00:00`).toISOString();

let n = 0;
const debit = (date: string, rupees: number, payee: { merchant?: string; vpa?: string; label?: string } = {}): Debit => ({
  transactionId: `tx-${n++}`,
  occurredAt: at(date),
  amount: paise(rupees * 100),
  label: payee.label ?? payee.merchant ?? null,
  vpa: payee.vpa ?? null,
  merchant: payee.merchant ?? null,
  accountId: 'hdfc',
  categoryId: 'subscriptions',
});

const netflix: RecurringPayment = {
  id: 'r1',
  name: 'Netflix',
  vpa: null,
  merchant: 'netflix',
  amount: paise(64900),
  cadence: 'monthly',
  anchorDay: 25,
  nextDue: '2026-10-25',
  accountId: 'card',
  categoryId: null,
  status: 'active',
  origin: 'manual',
  mandateRef: null,
  lastPaidAt: null,
  lastTransactionId: null,
};

describe('settleRecurring (REC-4)', () => {
  it('marks the occurrence paid and moves the due date a month on', () => {
    const paid = debit('2026-10-24', 649, { merchant: 'netflix com' });
    const { item, paid: used } = settleRecurring(netflix, [paid]);
    expect(used).toEqual([paid]);
    expect(item).toMatchObject({ nextDue: '2026-11-25', lastTransactionId: paid.transactionId });
  });

  it('catches up several months from an import, and is idempotent', () => {
    const debits = [debit('2026-08-25', 649, { merchant: 'netflix' }), debit('2026-09-26', 649, { merchant: 'netflix' })];
    const first = settleRecurring({ ...netflix, nextDue: '2026-08-25' }, debits);
    expect(first.paid).toHaveLength(2);
    expect(first.item.nextDue).toBe('2026-10-25');
    expect(settleRecurring(first.item, debits).paid).toHaveLength(0);
  });

  it('ignores debits too early, too late, at a far-off amount, or to another payee', () => {
    const debits = [
      debit('2026-10-20', 649, { merchant: 'netflix' }),
      debit('2026-11-06', 649, { merchant: 'netflix' }),
      debit('2026-10-25', 2000, { merchant: 'netflix' }),
      debit('2026-10-25', 649, { merchant: 'hotstar' }),
    ];
    expect(settleRecurring(netflix, debits).paid).toHaveLength(0);
  });

  it('counts a payee match up to 10 days late (decision 0063)', () => {
    const late = debit('2026-11-03', 649, { merchant: 'netflix' });
    const { item, paid } = settleRecurring(netflix, [late]);
    expect(paid).toEqual([late]);
    expect(item.nextDue).toBe('2026-11-25');
    // Weekly payments keep the 3-day window: 5 days late is next week's payment, paid early.
    const maid = { ...netflix, cadence: 'weekly' as const, anchorDay: null, vpa: 'maid@ybl', merchant: null, amount: paise(50000) };
    expect(settleRecurring(maid, [debit('2026-10-30', 500, { vpa: 'maid@ybl' })]).item.nextDue).toBe('2026-11-08');
  });

  it('takes a new price from the one payee match, and keeps the old price when a close one fits (decision 0063)', () => {
    const rise = debit('2026-10-25', 799, { merchant: 'netflix' });
    const { item, paid } = settleRecurring(netflix, [rise]);
    expect(paid).toEqual([rise]);
    expect(item.amount).toBe(paise(79900));
    const close = debit('2026-10-26', 650, { merchant: 'netflix' });
    const both = settleRecurring(netflix, [debit('2026-10-24', 799, { merchant: 'netflix' }), close]);
    expect(both.paid).toEqual([close]);
    expect(both.item.amount).toBe(netflix.amount);
    // Two charges from the same shop at other prices: neither is taken.
    const play = { ...netflix, merchant: 'google play', amount: paise(14900) };
    expect(settleRecurring(play, [debit('2026-10-24', 99, { merchant: 'google play' }), debit('2026-10-25', 199, { merchant: 'google play' })]).paid).toHaveLength(0);
  });

  it('moves on past a missed month to the occurrence a later payment paid (decision 0063)', () => {
    const december = debit('2026-12-26', 649, { merchant: 'netflix' });
    const { item, paid } = settleRecurring(netflix, [december]);
    expect(paid).toEqual([december]);
    expect(item.nextDue).toBe('2027-01-25');
  });

  it('matches when one payee name holds the other, spaces ignored, but never by a near spelling', () => {
    const play = { ...netflix, name: 'Google Play', merchant: normaliseMerchant('Google Play'), amount: paise(14900), accountId: null };
    const matches = (label: string) => settleRecurring(play, [debit('2026-10-25', 149, { merchant: normaliseMerchant(label) })]).paid.length === 1;
    for (const label of ['Google Play Store', 'GOOGLEPLAY', 'Google Playstore', 'GOOGLE*PLAY via Razorpay', 'google play', 'Google']) expect(matches(label)).toBe(true);
    for (const label of ['Google Pay Via ICICI', 'playstore@axisbank']) expect(matches(label)).toBe(false);
    // A short name still has to match exactly.
    const ola = { ...play, merchant: 'ola' };
    expect(settleRecurring(ola, [debit('2026-10-25', 149, { merchant: 'olacabs' })]).paid).toHaveLength(0);
  });

  it('matches by UPI ID when both sides have one', () => {
    const rent = { ...netflix, name: 'Rent', merchant: 'ravi kumar', vpa: 'ravi@okicici', amount: paise(2000000), nextDue: '2026-11-01', anchorDay: 1 };
    expect(settleRecurring(rent, [debit('2026-10-31', 20000, { vpa: 'ravi@okicici', merchant: 'ravi' })]).paid).toHaveLength(1);
    expect(settleRecurring(rent, [debit('2026-10-31', 20000, { vpa: 'other@okicici', merchant: 'ravi kumar' })]).paid).toHaveLength(0);
  });

  it('takes the only debit of the same amount from the same account when the payee is printed differently', () => {
    const autopay = { ...netflix, name: 'Google Play', merchant: 'google india digital services', amount: paise(14900), nextDue: '2026-10-23', anchorDay: 23, accountId: 'hdfc', origin: 'pre_debit' as const };
    const paid = debit('2026-10-23', 149, { merchant: 'google play' });
    expect(settleRecurring(autopay, [paid]).item).toMatchObject({ nextDue: '2026-11-23', lastTransactionId: paid.transactionId });
    // Two such debits, another account, or a different amount: not sure enough.
    expect(settleRecurring(autopay, [paid, debit('2026-10-24', 149, { merchant: 'zomato' })]).paid).toHaveLength(0);
    expect(settleRecurring({ ...autopay, accountId: 'card' }, [paid]).paid).toHaveLength(0);
    expect(settleRecurring(autopay, [debit('2026-10-23', 152, { merchant: 'google play' })]).paid).toHaveLength(0);
  });

  it('never takes a debit of the same amount on amount alone when the payment has its own payee (decision 0057)', () => {
    const yt = { ...netflix, name: 'YT Premium', merchant: 'google play', amount: paise(14900), nextDue: '2026-12-23', anchorDay: 23, accountId: 'hdfc' };
    const other = debit('2026-12-21', 149, { merchant: 'jio prepaid' });
    expect(settleRecurring(yt, [other]).paid).toHaveLength(0);
    // With no payee set, amount and account are all there is to go on.
    expect(settleRecurring({ ...yt, merchant: null }, [other]).paid).toHaveLength(1);
  });

  it('skips entries the user said did not pay it, and prefers the payment account', () => {
    const yt = { ...netflix, name: 'YT Premium', merchant: 'google play', amount: paise(14900), nextDue: '2026-12-23', anchorDay: 23, accountId: 'hdfc' };
    const wrong = debit('2026-12-21', 149, { merchant: 'google play' });
    const right = { ...debit('2026-12-24', 149, { merchant: 'google play via' }) };
    const elsewhere = { ...debit('2026-12-23', 149, { merchant: 'google play' }), accountId: 'card' };
    expect(settleRecurring({ ...yt, notPaidBy: [wrong.transactionId] }, [wrong, right]).paid).toEqual([right]);
    expect(settleRecurring(yt, [elsewhere, right]).paid).toEqual([right]);
  });

  it('never lets one debit pay two payments', () => {
    const paid = debit('2026-10-25', 649, { merchant: 'netflix' });
    const taken = new Set<string>();
    expect(settleRecurring(netflix, [paid], taken).paid).toHaveLength(1);
    expect(settleRecurring({ ...netflix, id: 'r2', merchant: 'netflix india' }, [paid], taken).paid).toHaveLength(0);
  });

  it('leaves paused and proposed payments alone', () => {
    const paid = debit('2026-10-25', 649, { merchant: 'netflix' });
    expect(settleRecurring({ ...netflix, status: 'paused' }, [paid]).paid).toHaveLength(0);
    expect(settleRecurring({ ...netflix, status: 'proposed' }, [paid]).paid).toHaveLength(0);
  });
});

describe('detectRecurring (REC-1)', () => {
  it('finds a monthly subscription', () => {
    const debits = ['2026-07-05', '2026-08-05', '2026-09-04', '2026-10-05'].map((d) => debit(d, 199, { merchant: 'spotify', label: 'SPOTIFY' }));
    const [proposal, ...rest] = detectRecurring(debits, [], '2026-10-23');
    expect(rest).toHaveLength(0);
    expect(proposal).toMatchObject({ name: 'SPOTIFY', cadence: 'monthly', amount: 19900, anchorDay: 5, nextDue: '2026-11-05' });
  });

  it('skips merchants paid at random, changing amounts, stale ones and known ones', () => {
    const swiggy = ['2026-10-01', '2026-10-03', '2026-10-20'].map((d) => debit(d, 300, { merchant: 'swiggy' }));
    const electricity = [['2026-07-10', 900], ['2026-08-10', 1400], ['2026-09-10', 2100]].map(([d, r]) => debit(d as string, r as number, { merchant: 'bescom' }));
    const old = ['2026-03-01', '2026-04-01', '2026-05-01'].map((d) => debit(d, 99, { merchant: 'old app' }));
    const known = ['2026-08-25', '2026-09-25', '2026-10-25'].map((d) => debit(d, 649, { merchant: 'netflix' }));
    expect(detectRecurring([...swiggy, ...electricity, ...old, ...known], [netflix], '2026-10-26')).toEqual([]);
  });

  it('finds weekly payments after four weeks', () => {
    const debits = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22'].map((d) => debit(d, 500, { vpa: 'maid@ybl' }));
    expect(detectRecurring(debits, [], '2026-10-23')[0]).toMatchObject({ cadence: 'weekly', anchorDay: null, nextDue: '2026-10-29' });
  });
});

describe('applyPreDebit (REC-1)', () => {
  const now = new Date(2026, 9, 23, 10);
  const notice = parsePreDebitText('hdfc', 'Rs.699.00 will be debited from your HDFC Bank Credit Card ending 5678 on 25-10-2026 towards NETFLIX. SI ID: SI1234567890', now)!;

  it('updates the matching payment with the bank’s date and amount', () => {
    const result = applyPreDebit([{ ...netflix, nextDue: '2026-10-24' }], notice, 'card');
    expect(result).toEqual({ update: expect.objectContaining({ id: 'r1', nextDue: '2026-10-25', amount: 69900, mandateRef: 'SI1234567890' }) });
  });

  it('starts tracking a new autopay', () => {
    const result = applyPreDebit([], notice, 'card');
    expect(result).toEqual({
      create: expect.objectContaining({ name: 'NETFLIX', merchant: 'netflix', status: 'active', origin: 'pre_debit', cadence: 'monthly', anchorDay: 25, accountId: 'card' }),
    });
  });

  it('turns a suggestion into a tracked payment, and skips a notice for an occurrence already paid', () => {
    expect(applyPreDebit([{ ...netflix, status: 'proposed' }], notice, null)).toEqual({ update: expect.objectContaining({ status: 'active' }) });
    expect(applyPreDebit([{ ...netflix, lastPaidAt: at('2026-10-25') }], notice, null)).toBeNull();
  });
});

describe('applyPreDebit with a UPI app mandate', () => {
  const now = new Date(2026, 10, 30, 8);
  const body =
    'ICICI Bank SAVINGS Account XX234 will be debited for Rs 12000.00 on 01-Dec-26 towards Autopay for ACME FINANCE , UPI Mandate, Unique Mandate Number 0a1b2c3d4e5f60718293a4b5c6d7e8f9@okicici';
  const notice = parsePreDebitText('icici', body, now)!;
  const misread: RecurringPayment = {
    ...netflix,
    id: 'r9',
    name: 'Autopay',
    merchant: 'autopay',
    vpa: null,
    amount: paise(1_200_000),
    accountId: 'icici',
    nextDue: '2026-12-01',
    mandateRef: null,
    origin: 'pre_debit',
  };

  it('names the payee after "Autopay for" and keeps the mandate number', () => {
    expect(notice).toMatchObject({ payee: 'ACME FINANCE', mandateRef: '0a1b2c3d4e5f60718293a4b5c6d7e8f9@okicici' });
  });

  it('renames a payment an older notice saved as "Autopay" instead of adding another', () => {
    const result = applyPreDebit([misread], notice, 'icici');
    expect(result).toEqual({
      update: expect.objectContaining({ id: 'r9', name: 'ACME FINANCE', merchant: 'acme finance', mandateRef: '0a1b2c3d4e5f60718293a4b5c6d7e8f9@okicici' }),
    });
  });

  it('names an "Autopay" payment after the debit that paid it', () => {
    const paid = { ...debit('2026-12-01', 12_000, { merchant: 'acme finance', label: 'ACME FINANCE' }), accountId: 'icici' };
    expect(settleRecurring(misread, [paid]).item).toMatchObject({ name: 'ACME FINANCE', merchant: 'acme finance', lastTransactionId: paid.transactionId });
  });

  it('leaves an "Autopay" payment of another amount or account alone', () => {
    expect(applyPreDebit([{ ...misread, amount: paise(50_000) }], notice, 'icici')).toEqual({ create: expect.objectContaining({ name: 'ACME FINANCE' }) });
    expect(applyPreDebit([misread], notice, 'hdfc')).toEqual({ create: expect.objectContaining({ name: 'ACME FINANCE' }) });
  });
});

describe('debitOf and dueState', () => {
  it('reads an SMS expense as a debit with its UPI ID', () => {
    const tx: LedgerTransaction = {
      id: 't',
      occurredAt: at('2026-10-05'),
      counterparty: 'SPOTIFY INDIA',
      kind: 'expense',
      status: 'confirmed',
      confidence: 0.95,
      reviewReason: null,
      categoryReason: null,
      categoryRuleId: null,
      userSetFields: [],
      note: null,
      postings: [
        { id: 'p1', accountId: 'hdfc', amount: paise(-19900) },
        { id: 'p2', accountId: 'music', amount: paise(19900) },
      ],
      sources: [{ id: 's', kind: 'sms', sender: 'HDFCBK', externalRef: null, fingerprint: 'f', parsedFields: { vpa: 'spotify@hdfcbank' }, receivedAt: at('2026-10-05'), confidence: 0.95, rawText: null }],
    };
    expect(debitOf(tx, (id) => id === 'hdfc')).toMatchObject({ amount: 19900, vpa: 'spotify@hdfcbank', merchant: 'spotify', accountId: 'hdfc', categoryId: 'music' });
    expect(debitOf({ ...tx, kind: 'income' }, (id) => id === 'hdfc')).toBeNull();
  });

  it('says a payment is overdue only after the 3-day window', () => {
    expect(dueState({ nextDue: '2026-10-25' }, '2026-10-23')).toEqual({ days: 2, overdue: false });
    expect(dueState({ nextDue: '2026-10-19' }, '2026-10-23')).toEqual({ days: -4, overdue: true });
  });
});

describe('shortfall (REC-3)', () => {
  const rent = { ...netflix, id: 'rent', accountId: 'hdfc', amount: paise(2000000), nextDue: '2026-11-01' };
  const sip = { ...netflix, id: 'sip', accountId: 'hdfc', amount: paise(500000), nextDue: '2026-11-05' };

  it('counts earlier payments from the same account', () => {
    const account = { balance: paise(2200000), liability: false };
    expect(shortfall(rent, [rent, sip], account)).toBeNull();
    expect(shortfall(sip, [rent, sip], account)).toBe(300000);
  });

  it('never warns about cards or payments with no account', () => {
    expect(shortfall(sip, [rent, sip], { balance: paise(-100), liability: true })).toBeNull();
    expect(shortfall({ ...sip, accountId: null }, [rent, sip], { balance: paise(0), liability: false })).toBeNull();
  });
});

describe('debitOf for payments into holdings', () => {
  const sip = {
    id: 't-sip',
    occurredAt: '2026-10-15T04:00:00.000Z',
    counterparty: 'MUTUAL FUNDS NC',
    kind: 'transfer' as const,
    status: 'confirmed' as const,
    confidence: 0.95,
    reviewReason: null,
    categoryReason: null,
    categoryRuleId: null,
    userSetFields: [],
    note: null,
    postings: [
      { id: 'p1', accountId: 'icici', amount: paise(-250_000) },
      { id: 'p2', accountId: 'fund', amount: paise(250_000) },
    ],
    sources: [],
  };
  it('counts a SIP turned into a transfer into a fund', () => {
    expect(debitOf(sip, (id) => id === 'icici' || id === 'fund', (id) => id === 'fund')).toMatchObject({ amount: 250_000, accountId: 'icici', categoryId: 'fund', merchant: 'mutual funds nc' });
  });
  it('ignores transfers between the user\'s own accounts', () => {
    expect(debitOf(sip, (id) => id === 'icici' || id === 'fund')).toBeNull();
  });
});

describe('linking payments by hand (decision 0057)', () => {
  const yt: RecurringPayment = { ...netflix, name: 'YT Premium', merchant: 'google play', amount: paise(14900), nextDue: '2027-01-23', anchorDay: 23, accountId: 'hdfc' };

  it('finds the due date a payment made early or late paid', () => {
    expect(occurrenceNear(yt, '2026-12-23')).toBe('2026-12-23');
    expect(occurrenceNear(yt, '2026-12-20')).toBe('2026-12-23');
    expect(occurrenceNear(yt, '2027-01-26')).toBe('2027-01-23');
    expect(occurrenceNear({ ...yt, anchorDay: 1, nextDue: '2027-01-01' }, '2026-12-29')).toBe('2027-01-01');
    expect(occurrenceNear({ ...yt, anchorDay: 31, nextDue: '2027-01-31' }, '2027-02-27')).toBe('2027-02-28');
    expect(occurrenceNear({ ...yt, cadence: 'weekly', anchorDay: null, nextDue: '2026-12-28' }, '2026-12-20')).toBe('2026-12-21');
    expect(occurrenceNear({ ...yt, cadence: 'quarterly', nextDue: '2027-03-23' }, '2026-12-22')).toBe('2026-12-23');
  });

  it('links an entry without moving the date on twice', () => {
    // A wrong match had already moved it to January; the real payment on 23 Dec still means "next 23 Jan".
    const real = debit('2026-12-23', 149, { merchant: 'google play via' });
    expect(linkPayment({ ...yt, notPaidBy: [real.transactionId] }, real)).toMatchObject({
      nextDue: '2027-01-23',
      lastTransactionId: real.transactionId,
      lastPaidAt: real.occurredAt,
      notPaidBy: [],
    });
  });

  it('unlinks a wrong entry, reopens its due date and never takes it again', () => {
    const wrong = debit('2026-12-21', 149, { merchant: 'jio' });
    const linked = { ...yt, lastTransactionId: wrong.transactionId, lastPaidAt: wrong.occurredAt };
    const unlinked = unlinkPayment(linked, wrong);
    expect(unlinked).toMatchObject({ nextDue: '2026-12-23', lastTransactionId: null, lastPaidAt: null, notPaidBy: [wrong.transactionId] });
    const real = debit('2026-12-23', 149, { merchant: 'google play via' });
    expect(settleRecurring(unlinked, [wrong, real]).paid).toEqual([real]);
  });

  it('offers entries whose payee and amount fit first, leaving out ones another payment holds', () => {
    const both = debit('2026-12-01', 149, { merchant: 'google play' });
    const payeeOnly = debit('2026-12-10', 999, { merchant: 'google play' });
    const amountOnly = debit('2026-12-15', 149, { merchant: 'jio' });
    const neither = debit('2026-12-16', 500, { merchant: 'zomato' });
    const held = debit('2026-12-17', 149, { merchant: 'google play' });
    expect(paymentCandidates(yt, [neither, amountOnly, payeeOnly, both, held], new Set([held.transactionId]))).toEqual([both, payeeOnly, amountOnly]);
  });
});
