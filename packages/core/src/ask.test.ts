import { describe, expect, it } from 'vitest';
import { EMPTY_QUERY, answerAsk, askMatches, askRange, readQuestion, type AskContext, type AskItem, type AskQuery } from './ask';

const ctx: AskContext = {
  accounts: [
    { id: 'hdfc', name: 'HDFC Savings' },
    { id: 'icici', name: 'ICICI Credit card' },
  ],
  people: [{ id: 'gobal', name: 'Gobal Nair' }],
  categories: [
    { id: 'food', name: 'Food', flow: 'expense' },
    { id: 'lunch', name: 'Lunch', flow: 'expense' },
    { id: 'groceries', name: 'Groceries', flow: 'expense' },
    { id: 'salary', name: 'Salary', flow: 'income' },
  ],
  today: '2026-12-15', // a Tuesday
  decimals: 2,
};

const read = (q: string) => readQuestion(q, ctx);

describe('readQuestion (AI-2, without AI)', () => {
  it('reads a simple question fully', () => {
    const r = read('How much did I spend on food last month?');
    expect(r.query).toMatchObject({ from: '2026-11-01', to: '2026-11-30', flow: 'out', categoryIds: ['food'], measure: 'total', groupBy: 'none' });
    expect(r.rest).toEqual([]);
    expect(r.dated).toBe(true);
  });

  it('leaves payee words and things it cannot read in rest', () => {
    expect(read('how much on swiggy this month').rest).toEqual(['swiggy']);
    const diwali = read('What did I spend on Swiggy since Diwali?');
    expect(diwali.rest).toEqual(['swiggy', 'diwali']);
    expect(diwali.dated).toBe(false);
  });

  it('reads date phrases', () => {
    expect(read('spent today').query).toMatchObject({ from: '2026-12-15', to: '2026-12-15' });
    expect(read('spent yesterday').query).toMatchObject({ from: '2026-12-14', to: '2026-12-14' });
    expect(read('spent this week').query).toMatchObject({ from: '2026-12-14', to: '2026-12-15' });
    expect(read('spent last week').query).toMatchObject({ from: '2026-12-07', to: '2026-12-13' });
    expect(read('spent this year').query).toMatchObject({ from: '2026-01-01', to: '2026-12-15' });
    expect(read('spent last year').query).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
    expect(read('spent in the last 10 days').query).toMatchObject({ from: '2026-12-06', to: '2026-12-15' });
    expect(read('spent in the last 3 months').query).toMatchObject({ from: '2026-10-01', to: '2026-12-15' });
    expect(read('food in march').query).toMatchObject({ from: '2026-03-01', to: '2026-03-31' });
    expect(read('food since oct').query).toMatchObject({ from: '2026-10-01', to: '2026-12-15' });
    expect(read('food in nov 2025').query).toMatchObject({ from: '2025-11-01', to: '2025-11-30' });
    expect(read('food in 2025').query).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
    expect(read('food in december').query).toMatchObject({ from: '2026-12-01', to: '2026-12-15' });
    expect(read('since sunday').query).toMatchObject({ from: '2026-12-13', to: '2026-12-15' });
  });

  it('does not read shop names as months', () => {
    const r = read('how much at dmart and decathlon');
    expect(r.dated).toBe(false);
    expect(r.rest).toEqual(['dmart', 'decathlon']);
    expect(read('may I see food').dated).toBe(false);
  });

  it('reads accounts, people and money in', () => {
    expect(read('how much did I pay with my ICICI card in november').query).toMatchObject({ accountIds: ['icici'], from: '2026-11-01' });
    expect(read('what did I spend with Gobal').query.peopleIds).toEqual(['gobal']);
    expect(read('how much salary this year').query.flow).toBe('in');
    expect(read('how much did I earn in 2025').query.flow).toBe('in');
  });

  it('reads amount ranges in minor units', () => {
    expect(read('food over 500').query).toMatchObject({ min: 50000, max: null });
    expect(read('food under 2k').query).toMatchObject({ min: null, max: 200000 });
    expect(read('food more than 99.50').query.min).toBe(9950);
    expect(read('spends between 100 and 300').query).toMatchObject({ min: 10000, max: 30000 });
    expect(read('food over 500').rest).toEqual([]);
  });

  it('reads what to work out and how to group it', () => {
    expect(read('how many times did I order swiggy').query.measure).toBe('count');
    expect(read('how often do I eat lunch out').query.measure).toBe('count');
    expect(read('average spend on groceries per month').query).toMatchObject({ measure: 'average', groupBy: 'none' });
    expect(read('list food entries over 1000').query.measure).toBe('list');
    expect(read('food by month this year').query.groupBy).toBe('month');
    expect(read('spends by category last month').query.groupBy).toBe('category');
    expect(read('where do I spend the most').query.groupBy).toBe('payee');
    expect(read('top shops this month').query.groupBy).toBe('payee');
    expect(read('spends per account').query.groupBy).toBe('account');
  });
});

describe('askRange', () => {
  it('defaults to the last 12 months and never runs past today', () => {
    expect(askRange({ from: null, to: null }, '2026-12-15')).toEqual({ from: '2026-01-01', to: '2026-12-15' });
    expect(askRange({ from: '2026-12-01', to: '2027-01-31' }, '2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-15' });
  });
});

const item = (over: Partial<AskItem>): AskItem => {
  const base = { kind: 'expense', home: -10000, spending: true, ...over };
  // As the app reads them: a spend or refund counts out, income in, the rest nowhere.
  const flow = over.flow !== undefined ? over.flow : base.kind === 'expense' && base.spending ? 'out' : base.kind === 'income' && base.spending ? 'in' : null;
  const counted = over.counted !== undefined ? over.counted : base.home === null || flow === null ? null : flow === 'out' ? -base.home : base.home;
  return baseItem({ ...over, flow, counted });
};

const baseItem = (over: Partial<AskItem>): AskItem => ({
  id: 'x',
  day: '2026-12-10',
  kind: 'expense',
  home: -10000,
  flow: 'out',
  counted: 10000,
  categoryId: 'lunch',
  categoryParentId: 'food',
  categoryName: 'Food › Lunch',
  spending: true,
  accountIds: ['hdfc', 'cat-lunch'],
  ownAccountId: 'hdfc',
  payee: 'Swiggy',
  note: '',
  ...over,
});

const items: AskItem[] = [
  item({ id: 'a', day: '2026-12-10', home: -45000 }),
  item({ id: 'b', day: '2026-11-20', home: -30000, payee: 'Zomato', accountIds: ['icici', 'gobal'], ownAccountId: 'icici' }),
  item({ id: 'c', day: '2026-11-05', home: 5000 }), // a refund from Swiggy
  item({ id: 'd', day: '2026-11-01', home: -200000, categoryId: 'groceries', categoryParentId: null, categoryName: 'Groceries', payee: 'DMart' }),
  item({ id: 'e', day: '2026-11-30', kind: 'income', home: 9000000, categoryId: 'salary', categoryParentId: null, categoryName: 'Salary', payee: 'ACME' }),
  item({ id: 'f', day: '2026-11-12', kind: 'transfer', home: -500000, categoryId: null, categoryParentId: null, categoryName: '' }),
  item({ id: 'g', day: '2026-11-15', home: -100000, spending: false, payee: 'Groww' }),
  item({ id: 'h', day: '2026-12-11', home: null, payee: 'Swiggy' }),
];
const ask = (over: Partial<AskQuery>) => ({ ...EMPTY_QUERY, ...over });

describe('answerAsk (AI-2)', () => {
  const today = '2026-12-15';

  it('totals spends, with refunds lowering them, and leaves out transfers, investments and income', () => {
    const a = answerAsk(items, ask({ from: '2026-11-01', to: '2026-12-15' }), today);
    expect(a.value).toBe(45000 + 30000 - 5000 + 200000);
    expect(a.count).toBe(5);
    expect(a.unpriced).toBe(1);
    expect(a.ids).toEqual(['a', 'b', 'c', 'd', 'h']);
    expect(a.months).toBe(2);
    expect(a.average).toBe(135000);
  });

  it('totals money in', () => {
    expect(answerAsk(items, ask({ flow: 'in' }), today)).toMatchObject({ value: 9000000, count: 1, ids: ['e'] });
  });

  it('narrows by category with its sub-categories, payee words, accounts and people', () => {
    expect(answerAsk(items, ask({ categoryIds: ['food'] }), today).ids).toEqual(['a', 'b', 'c', 'h']);
    expect(answerAsk(items, ask({ words: ['swiggy'] }), today).ids).toEqual(['a', 'c', 'h']);
    expect(answerAsk(items, ask({ words: ['zomato', 'dmart'] }), today).ids).toEqual(['b', 'd']);
    expect(answerAsk(items, ask({ accountIds: ['icici'] }), today).ids).toEqual(['b']);
    expect(answerAsk(items, ask({ peopleIds: ['gobal'] }), today).ids).toEqual(['b']);
  });

  it('applies amount ranges to the entry size, keeping unpriced entries', () => {
    expect(answerAsk(items, ask({ min: 30000 }), today).ids).toEqual(['a', 'b', 'd', 'h']);
    expect(answerAsk(items, ask({ max: 30000 }), today).ids).toEqual(['b', 'c', 'h']);
  });

  it('groups by payee, biggest first, and by month in order', () => {
    const byPayee = answerAsk(items, ask({ groupBy: 'payee' }), today).groups;
    expect(byPayee.map((g) => [g.label, g.value, g.count])).toEqual([
      ['DMart', 200000, 1],
      ['Swiggy', 40000, 3],
      ['Zomato', 30000, 1],
    ]);
    const byMonth = answerAsk(items, ask({ groupBy: 'month' }), today).groups;
    expect(byMonth.map((g) => [g.key, g.value])).toEqual([
      ['2026-11', 225000],
      ['2026-12', 45000],
    ]);
    expect(answerAsk(items, ask({ groupBy: 'category' }), today).groups.map((g) => g.key)).toEqual(['groceries', 'food']);
    expect(answerAsk(items, ask({ groupBy: 'account' }), today).groups.map((g) => g.key)).toEqual(['hdfc', 'icici']);
  });

  it('matches dates inclusively', () => {
    expect(askMatches(items[0]!, ask({ from: '2026-12-10', to: '2026-12-10' }), today)).toBe(true);
    expect(askMatches(items[0]!, ask({ from: '2026-12-11' }), today)).toBe(false);
  });

  it("counts the user's share and nets refunds, as Budgets does (decision 0063)", () => {
    const counted = [
      // A dinner split with a friend: 1,000 left the account, 500 was the user's.
      item({ id: 's1', home: -100000, counted: 50000 }),
      // A share someone else paid: nothing left the account, 300 was spent.
      item({ id: 's2', home: 0, counted: 30000 }),
      // A refund on a spending category reads as money in on the account, but lowers spending.
      item({ id: 's3', kind: 'income', home: 20000, flow: 'out', counted: -20000 }),
    ];
    expect(answerAsk(counted, ask({}), today).value).toBe(60000);
    expect(answerAsk(counted, ask({ flow: 'in' }), today).value).toBe(0);
  });
});
