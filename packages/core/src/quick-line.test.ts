import { describe, expect, it } from 'vitest';
import { amountInLine, lineNamesADay, maskLine, needsAi, readLine, type LineContext } from './quick-line';

const ctx: LineContext = {
  accounts: [
    { id: 'hdfc', name: 'HDFC Savings' },
    { id: 'cash', name: 'Cash' },
    { id: 'icici', name: 'ICICI Credit card' },
  ],
  people: [
    { id: 'gobal', name: 'Gobal Nair' },
    { id: 'asha', name: 'Asha' },
  ],
  categories: [
    { id: 'food', name: 'Food', flow: 'expense' },
    { id: 'lunch', name: 'Lunch', flow: 'expense' },
    { id: 'groceries', name: 'Groceries', flow: 'expense' },
    { id: 'salary', name: 'Salary', flow: 'income' },
  ],
  today: '2026-12-15', // a Tuesday
};

describe('readLine (AI-1, without AI)', () => {
  it('reads the example from decision 0051', () => {
    const d = readLine('450 lunch with Gobal, split half, HDFC card', ctx);
    expect(d).toMatchObject({ amountText: '450', direction: 'debit', accountId: 'hdfc', categoryId: 'lunch', peopleIds: ['gobal'], split: true, paidById: null, rest: '' });
    expect(needsAi(d)).toBe(false);
  });

  it('reads amounts with rupee signs, commas, paise and k', () => {
    expect(readLine('₹1,200.50 groceries', ctx).amountText).toBe('1200.50');
    expect(readLine('rs.99 lunch', ctx).amountText).toBe('99');
    expect(readLine('2k grocery', ctx)).toMatchObject({ amountText: '2000', categoryId: 'groceries' });
    expect(readLine('1,25,000 salary', ctx)).toMatchObject({ amountText: '125000', direction: 'credit', categoryId: 'salary' });
  });

  it('reads days: yesterday, day before yesterday and weekdays', () => {
    expect(readLine('300 lunch yesterday', ctx).date).toBe('2026-12-14');
    expect(readLine('300 lunch day before yesterday', ctx).date).toBe('2026-12-13');
    expect(readLine('300 lunch on sunday', ctx).date).toBe('2026-12-13');
    expect(readLine('300 lunch tuesday', ctx).date).toBe('2026-12-15');
    expect(readLine('300 lunch', ctx).date).toBeNull();
  });

  it('knows who paid, and money in', () => {
    expect(readLine('800 dinner Gobal paid', ctx)).toMatchObject({ paidById: 'gobal', peopleIds: [] });
    expect(readLine('800 dinner paid by Asha', ctx)).toMatchObject({ paidById: 'asha' });
    expect(readLine('500 Asha paid me back', ctx)).toMatchObject({ direction: 'credit', peopleIds: ['asha'], paidById: null });
  });

  it('leaves words it cannot place for AI, and says so', () => {
    const d = readLine('640 biryani at paradise cash', ctx);
    expect(d).toMatchObject({ amountText: '640', accountId: 'cash', categoryId: null, rest: 'biryani paradise' });
    expect(needsAi(d)).toBe(true);
    expect(needsAi(readLine('lunch with asha', ctx))).toBe(true);
  });

  it('matches a first name only when no one else shares it', () => {
    const twins = { ...ctx, people: [{ id: 'a', name: 'Ravi Kumar' }, { id: 'b', name: 'Ravi Shankar' }] };
    expect(readLine('200 tea ravi', twins).peopleIds).toEqual([]);
    expect(readLine('200 tea ravi shankar', twins).peopleIds).toEqual(['b']);
  });
});

describe('maskLine', () => {
  it('swaps people and accounts for placeholders, and drops long digit runs', () => {
    const m = maskLine('450 biryani with Gobal Nair and Asha from HDFC, ref 98765432', ctx);
    expect(m.text).toBe('450 biryani with P1 and P2 from A1 ref');
    expect(m.people).toEqual(new Map([['P1', 'gobal'], ['P2', 'asha']]));
    expect(m.accounts).toEqual(new Map([['A1', 'hdfc']]));
    expect(m.text).not.toMatch(/gobal|asha|hdfc/i);
  });

  it('gives the same person one placeholder', () => {
    expect(maskLine('Gobal paid, split with gobal', ctx).text).toBe('P1 paid split with P1');
  });
});

describe('checks on an AI draft', () => {
  it('accepts only an amount the user typed', () => {
    expect(amountInLine('450', '450 biryani')).toBe(true);
    expect(amountInLine('450.00', '₹450 biryani')).toBe(true);
    expect(amountInLine('2000', '2k at dmart')).toBe(true);
    expect(amountInLine('45', '450 biryani')).toBe(false);
    expect(amountInLine('500', 'biryani')).toBe(false);
  });

  it('knows whether the line names a day', () => {
    expect(lineNamesADay('biryani yesterday')).toBe(true);
    expect(lineNamesADay('biryani on 12th')).toBe(true);
    expect(lineNamesADay('biryani 3 dec')).toBe(true);
    expect(lineNamesADay('450 biryani')).toBe(false);
  });
});
