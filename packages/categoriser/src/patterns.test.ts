import { describe, expect, it } from 'vitest';
import { paise } from '@money-plant/core';
import {
  describePattern,
  patternParts,
  proposePatterns,
  shouldOfferAutoConfirm,
  shouldOfferPause,
  widenedPattern,
  type Correction,
  type PatternMatch,
  type Rule,
} from './index';

const rule = (over: Partial<Rule> & Pick<Rule, 'match' | 'categoryId'>): Rule => ({
  id: 'r1',
  status: 'active',
  autoConfirm: true,
  hits: 0,
  misses: 0,
  ...over,
});

describe('proposePatterns (CAT-8)', () => {
  const now = new Date('2026-10-22T12:00:00.000Z');
  const correction = (i: number, over: Partial<Correction> = {}): Correction => ({
    transactionId: `t${i}`,
    categoryId: 'cat:transport.bus',
    direction: 'debit',
    amount: paise(2000),
    accountId: 'hdfc',
    payeeKind: 'person',
    minuteOfDay: 8 * 60 + 15 + i * 10,
    weekday: 1 + (i % 5),
    occurredAt: `2026-10-${String(10 + i).padStart(2, '0')}T03:00:00.000Z`,
    ...over,
  });

  it('proposes a pattern after three agreeing corrections', () => {
    const [proposal] = proposePatterns([correction(0), correction(1, { amount: paise(2500) }), correction(2, { amount: paise(1800) })], [], now);
    expect(proposal).toBeDefined();
    expect(proposal!.categoryId).toBe('cat:transport.bus');
    expect(proposal!.transactionIds).toHaveLength(3);
    const { match } = proposal!;
    expect(match).toMatchObject({ direction: 'debit', startMinute: 480, endMinute: 540, weekdays: [1, 2, 3, 4, 5], accountId: 'hdfc', payeeKind: 'person' });
    expect(match.minAmount).toBeLessThanOrEqual(1800);
    expect(match.maxAmount).toBeGreaterThanOrEqual(2500);
    expect(Number.isInteger(match.minAmount) && Number.isInteger(match.maxAmount)).toBe(true);
    expect(describePattern(match, 'HDFC Bank ••1234', 'INR')).toMatch(/^₹\d+ to ₹\d+ from HDFC Bank ••1234 with people, weekdays 8 am to 9 am$/);
  });

  it('needs three corrections within 30 days', () => {
    expect(proposePatterns([correction(0), correction(1)], [], now)).toEqual([]);
    const old = correction(2, { occurredAt: '2026-09-01T03:00:00.000Z' });
    expect(proposePatterns([correction(0), correction(1), old], [], now)).toEqual([]);
  });

  it('needs amounts in one band and times in one window', () => {
    expect(proposePatterns([correction(0), correction(1), correction(2, { amount: paise(9000) })], [], now)).toEqual([]);
    expect(proposePatterns([correction(0), correction(1), correction(2, { minuteOfDay: 19 * 60 })], [], now)).toEqual([]);
  });

  it('does not propose again what the user declined', () => {
    const corrections = [correction(0), correction(1), correction(2)];
    const [proposal] = proposePatterns(corrections, [], now);
    const declined = rule({ status: 'declined', match: proposal!.match, categoryId: proposal!.categoryId });
    expect(proposePatterns(corrections, [declined], now)).toEqual([]);
  });

  it('offers a declined idea again once 3 corrections fall outside it', () => {
    const declined = rule({ status: 'declined', match: proposePatterns([correction(0), correction(1), correction(2)], [], now)[0]!.match, categoryId: 'cat:transport.bus' });
    const later = [3, 4, 5].map((i) => correction(i, { amount: paise(2700) }));
    expect(proposePatterns(later, [declined], now)).toHaveLength(1);
  });
});

describe('widening patterns (decision 0033)', () => {
  const now = new Date('2026-10-22T12:00:00.000Z');
  // Breakfast: ₹30 to ₹50, weekdays 9 to 10 am.
  const breakfast: PatternMatch = {
    kind: 'pattern',
    direction: 'debit',
    minAmount: paise(3000),
    maxAmount: paise(5000),
    startMinute: 9 * 60,
    endMinute: 10 * 60,
    weekdays: [1, 2, 3, 4, 5],
    accountId: 'hdfc',
    payeeKind: 'business',
  };
  const existing = rule({ id: 'breakfast', status: 'active', match: breakfast, categoryId: 'cat:food.breakfast' });
  const correction = (i: number, over: Partial<Correction> = {}): Correction => ({
    transactionId: `t${i}`,
    categoryId: 'cat:food.breakfast',
    direction: 'debit',
    amount: paise(4000),
    accountId: 'hdfc',
    payeeKind: 'business',
    minuteOfDay: 9 * 60 + 30,
    weekday: 1 + (i % 5),
    occurredAt: `2026-10-${String(10 + i).padStart(2, '0')}T03:00:00.000Z`,
    ...over,
  });

  it('widens the amounts when the price goes up', () => {
    const [proposal] = proposePatterns([0, 1, 2].map((i) => correction(i, { amount: paise(6000) })), [existing], now);
    expect(proposal).toMatchObject({ replaces: 'breakfast', categoryId: 'cat:food.breakfast' });
    expect(proposal!.match).toMatchObject({ minAmount: 3000, startMinute: 540, endMinute: 600 });
    expect(proposal!.match.maxAmount).toBeGreaterThanOrEqual(6000);
  });

  it('widens the hours when the time moves later', () => {
    const [proposal] = proposePatterns([0, 1, 2].map((i) => correction(i, { minuteOfDay: 10 * 60 + 15 })), [existing], now);
    expect(proposal).toMatchObject({ replaces: 'breakfast' });
    expect(proposal!.match).toMatchObject({ minAmount: 3000, maxAmount: 5000, startMinute: 540, endMinute: 660 });
  });

  it('leaves the pattern alone for fewer than 3 corrections outside it', () => {
    const corrections = [correction(0), correction(1), correction(2, { amount: paise(6000) })];
    expect(proposePatterns(corrections, [existing], now)).toEqual([]);
  });

  it('starts a separate pattern for a far-off habit', () => {
    const [proposal] = proposePatterns([0, 1, 2].map((i) => correction(i, { minuteOfDay: 20 * 60, amount: paise(30000) })), [existing], now);
    expect(proposal).toBeDefined();
    expect(proposal!.replaces).toBeUndefined();
  });

  it('does not offer a widening the user declined', () => {
    const corrections = [0, 1, 2].map((i) => correction(i, { amount: paise(6000) }));
    const [proposal] = proposePatterns(corrections, [existing], now);
    const declined = rule({ id: 'no', status: 'declined', match: proposal!.match, categoryId: 'cat:food.breakfast' });
    expect(proposePatterns(corrections, [existing, declined], now)).toEqual([]);
  });

  it('finds the pattern a proposal widens', () => {
    const [proposal] = proposePatterns([0, 1, 2].map((i) => correction(i, { amount: paise(6000) })), [existing], now);
    const proposed = rule({ id: 'p', status: 'proposed', match: proposal!.match, categoryId: 'cat:food.breakfast' });
    expect(widenedPattern(proposed, [existing, proposed])?.id).toBe('breakfast');
    expect(widenedPattern(existing, [existing])).toBeNull();
  });

  it('offers to pause a pattern corrected more than it was right', () => {
    expect(shouldOfferPause({ ...existing, hits: 1, misses: 3 }, null)).toBe(true);
    expect(shouldOfferPause({ ...existing, hits: 5, misses: 3 }, null)).toBe(false);
    expect(shouldOfferPause({ ...existing, hits: 1, misses: 4 }, 3)).toBe(false);
    expect(shouldOfferPause({ ...existing, hits: 1, misses: 6 }, 3)).toBe(true);
    expect(shouldOfferPause({ ...existing, status: 'paused', hits: 0, misses: 9 }, null)).toBe(false);
  });

  it('offers to file by itself a pattern that asks first and keeps being right (decision 0037)', () => {
    const asking = { ...existing, autoConfirm: false };
    expect(shouldOfferAutoConfirm({ ...asking, hits: 8, misses: 0 }, null)).toBe(true);
    expect(shouldOfferAutoConfirm({ ...asking, hits: 7, misses: 0 }, null)).toBe(false);
    expect(shouldOfferAutoConfirm({ ...asking, hits: 15, misses: 2 }, null)).toBe(false);
    expect(shouldOfferAutoConfirm({ ...asking, hits: 16, misses: 2 }, null)).toBe(true);
    expect(shouldOfferAutoConfirm({ ...asking, hits: 12, misses: 0 }, 8)).toBe(false);
    expect(shouldOfferAutoConfirm({ ...asking, hits: 16, misses: 0 }, 8)).toBe(true);
    expect(shouldOfferAutoConfirm({ ...existing, autoConfirm: true, hits: 20, misses: 0 }, null)).toBe(false);
    expect(shouldOfferAutoConfirm({ ...asking, status: 'paused', hits: 20, misses: 0 }, null)).toBe(false);
  });

  it('splits a pattern into chip labels', () => {
    const parts = patternParts(
      { kind: 'pattern', direction: 'debit', minAmount: paise(2200), maxAmount: paise(3800), startMinute: 9 * 60, endMinute: 10 * 60, weekdays: [1, 2, 3, 4, 5], accountId: 'icici', payeeKind: 'person' },
      { name: 'ICICI Bank ••456', currency: 'INR' },
      'INR',
    );
    expect(parts).toEqual({ time: '9 am to 10 am', days: 'Weekdays', amount: '₹22 to ₹38', payee: 'To a person', account: 'From ICICI Bank ••456' });
  });

  it("shows amounts in the account's own currency, never assuming rupees", () => {
    const match: PatternMatch = { ...breakfast, minAmount: paise(1250), maxAmount: paise(2000) };
    expect(patternParts(match, { name: 'Wise USD', currency: 'USD' }, 'INR').amount).toBe('$12.50 to $20');
    expect(patternParts({ ...match, accountId: null }, null, 'KWD').amount).toBe('KWD 1.250 to KWD 2');
    expect(describePattern(match, 'Wise USD', 'USD')).toMatch(/^\$12\.50 to \$20 from Wise USD with businesses, weekdays 9 am to 10 am$/);
  });
});
