import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, STANDARD_CATEGORIES, categoryForKey, categoryPath, flowOfKey, parentKey, type UserCategory } from './categories';

const categories: UserCategory[] = STANDARD_CATEGORIES.map((c) => ({
  id: `cat:${c.key}`,
  name: c.name,
  key: c.key,
  parentId: parentKey(c.key) ? `cat:${parentKey(c.key)}` : null,
}));

describe('default categories', () => {
  it('is two levels deep with unique keys (CAT-1, CAT-5)', () => {
    const keys = STANDARD_CATEGORIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key.split('.').length).toBeLessThanOrEqual(2);
      const parent = parentKey(key);
      if (parent) expect(keys).toContain(parent);
    }
  });

  it('starts new users with a short flat list that the dictionary keys land in (CAT-1)', () => {
    const standard = new Set(STANDARD_CATEGORIES.map((c) => c.key));
    for (const c of DEFAULT_CATEGORIES) expect(standard.has(c.key)).toBe(true);
    const defaults: UserCategory[] = DEFAULT_CATEGORIES.map((c) => ({ id: c.key, name: c.name, key: c.key, parentId: null }));
    expect(categoryForKey(defaults, 'food.groceries')?.name).toBe('Groceries');
    expect(categoryForKey(defaults, 'food.delivery')?.name).toBe('Food');
    expect(categoryForKey(defaults, 'housing.rent')?.name).toBe('Rent');
    expect(categoryForKey(defaults, 'income.interest')?.name).toBe('Other income');
    expect(categoryForKey(defaults, 'loans.emi')).toBeNull();
  });

  it('keeps family and gifts apart, and bonus apart from other income (CAT-1)', () => {
    const defaults: UserCategory[] = DEFAULT_CATEGORIES.map((c) => ({ id: c.key, name: c.name, key: c.key, parentId: null }));
    expect(categoryForKey(defaults, 'family.gifts')?.name).toBe('Gifts');
    expect(categoryForKey(defaults, 'family.support')?.name).toBe('Family');
    expect(categoryForKey(defaults, 'family.donations')?.name).toBe('Family');
    expect(categoryForKey(defaults, 'income.bonus')?.name).toBe('Bonus');
    expect(categoryForKey(defaults, 'income.salary')?.name).toBe('Salary');
  });

  it('puts investments and cash withdrawals in their own group, not spending (BUD-1)', () => {
    expect(flowOfKey('investments')).toBe('moved');
    expect(flowOfKey('investments.sip')).toBe('moved');
    expect(flowOfKey('cash')).toBe('moved');
    const moved = DEFAULT_CATEGORIES.filter((c) => c.flow === 'moved').map((c) => c.name);
    expect(moved).toEqual(['Investments', 'Cash withdrawal']);
  });

  it('falls back to the parent when a sub-category is missing', () => {
    const withoutLunch = categories.filter((c) => c.key !== 'food.lunch');
    expect(categoryForKey(withoutLunch, 'food.lunch')?.id).toBe('cat:food');
    expect(categoryPath(categories, 'cat:food.lunch')).toBe('Food > Lunch');
  });

  it('takes the flow of the parent for an unknown sub-key', () => {
    expect(flowOfKey('income.freelance')).toBe('income');
    expect(flowOfKey('investments.gold')).toBe('moved');
    expect(flowOfKey('food.biryani')).toBe('expense');
    expect(flowOfKey(null)).toBe('expense');
  });
});
