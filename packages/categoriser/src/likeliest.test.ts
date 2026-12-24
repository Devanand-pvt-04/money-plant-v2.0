import { describe, expect, it } from 'vitest';
import { paise } from '@money-plant/core';
import { likeliestCategories, type PickedEntry } from './likeliest';

const entry = (categoryId: string, over: Partial<PickedEntry> = {}): PickedEntry => ({
  categoryId,
  direction: 'debit',
  payeeKind: 'business',
  amount: paise(30_000),
  currency: 'INR',
  minuteOfDay: 13 * 60,
  ...over,
});

describe('likeliestCategories', () => {
  it('prefers categories picked for similar entries', () => {
    const history = [
      entry('food'),
      entry('food'),
      entry('travel', { amount: paise(500_000), minuteOfDay: 8 * 60 }),
      entry('travel', { amount: paise(500_000), minuteOfDay: 8 * 60 }),
      entry('shopping', { amount: paise(30_000) }),
    ];
    expect(likeliestCategories(history, { ...entry('x'), amount: paise(25_000) })).toEqual(['food', 'shopping']);
    expect(likeliestCategories(history, { ...entry('x'), amount: paise(450_000), minuteOfDay: 9 * 60 })).toEqual(['travel', 'food']);
  });

  it('ignores the other direction and breaks ties by the latest pick', () => {
    const history = [entry('salary', { direction: 'credit' }), entry('food'), entry('fuel')];
    expect(likeliestCategories(history, entry('x'))).toEqual(['fuel', 'food']);
    expect(likeliestCategories(history, entry('x'), 1)).toEqual(['fuel']);
  });

  it('returns nothing without history', () => {
    expect(likeliestCategories([], entry('x'))).toEqual([]);
  });
});
