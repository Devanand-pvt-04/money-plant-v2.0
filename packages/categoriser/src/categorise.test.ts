import { describe, expect, it } from 'vitest';
import { paise } from '@money-plant/core';
import {
  STANDARD_CATEGORIES,
  categorise,
  localTime,
  lookupBuiltin,
  normaliseMerchant,
  parentKey,
  ruleFromEntry,
  type CategoriseInput,
  type Rule,
  type UserCategory,
} from './index';

const categories: UserCategory[] = STANDARD_CATEGORIES.map((c) => ({
  id: `cat:${c.key}`,
  name: c.name,
  key: c.key,
  parentId: parentKey(c.key) ? `cat:${parentKey(c.key)}` : null,
}));

const base: CategoriseInput = {
  direction: 'debit',
  amount: paise(45000),
  counterparty: 'SWIGGY LIMITED',
  vpa: 'swiggy@axisbank',
  accountId: 'hdfc',
  minuteOfDay: 13 * 60,
  weekday: 3,
  payeeKind: 'business',
};

const rule = (over: Partial<Rule> & Pick<Rule, 'match' | 'categoryId'>): Rule => ({
  id: 'r1',
  status: 'active',
  autoConfirm: true,
  hits: 0,
  misses: 0,
  ...over,
});

describe('normaliseMerchant', () => {
  it('makes variants of one merchant compare equal', () => {
    expect(normaliseMerchant('SWIGGY LIMITED')).toBe('swiggy');
    expect(normaliseMerchant('Swiggy Pvt. Ltd.')).toBe('swiggy');
    expect(normaliseMerchant('swiggy@axisbank')).toBe('swiggy');
  });
});

describe('merchant dictionary', () => {
  it('knows common Indian merchants, the specific ones first', () => {
    expect(lookupBuiltin('SWIGGY INSTAMART', null)?.key).toBe('food.groceries');
    expect(lookupBuiltin('SWIGGY', null)?.key).toBe('food.delivery');
    expect(lookupBuiltin('UBER INDIA SYSTEMS', null)?.key).toBe('transport.cab');
    expect(lookupBuiltin(null, 'netflix.upi@hdfcbank')?.key).toBe('entertainment.subscriptions');
    expect(lookupBuiltin('RAVI KUMAR', 'ravi.k@okaxis')).toBeNull();
  });

  it("doesn't read common words as merchants (decision 0063)", () => {
    expect(lookupBuiltin('VI JAYAN', null)).toBeNull();
    expect(lookupBuiltin('BRIGHT IDEA STUDIO', null)).toBeNull();
    expect(lookupBuiltin('RENT A BIKE GOA', null)).toBeNull();
    expect(lookupBuiltin('SEA SHELL CAFE', null)).toBeNull();
    expect(lookupBuiltin('DISTRICT COURT FEES', null)).toBeNull();
    expect(lookupBuiltin('APOLLO TYRES', null)).toBeNull();
    expect(lookupBuiltin('VODAFONE IDEA LTD', null)?.key).toBe('bills.recharge');
    expect(lookupBuiltin('SHELL INDIA MARKETS', null)?.key).toBe('transport.fuel');
    expect(lookupBuiltin('APOLLO PHARMACY', null)?.key).toBe('health.medicines');
    expect(lookupBuiltin('APOLLO HOSPITALS', null)?.key).toBe('health.doctor');
    expect(lookupBuiltin('RENTOK', null)?.key).toBe('housing.rent');
  });

  it('files Jio Cinema and Amazon Prime as streaming', () => {
    expect(lookupBuiltin('JIO CINEMA', null)?.key).toBe('entertainment.subscriptions');
    expect(lookupBuiltin('AMAZON PRIME', null)?.key).toBe('entertainment.subscriptions');
    expect(lookupBuiltin('RELIANCE JIO', null)?.key).toBe('bills.recharge');
    expect(lookupBuiltin('AMAZON', null)?.key).toBe('shopping.online');
  });
});

describe('amounts and currency (decision 0063)', () => {
  const band = rule({ match: { kind: 'rule', merchant: 'swiggy', minAmount: paise(10000), maxAmount: paise(50000) }, categoryId: 'cat:food.eating_out' });
  const ctx = (currency: string) => ({ rules: [band], categories, homeCurrency: 'INR', currencyOf: () => currency });

  it('compares a rule amount only in the main currency', () => {
    expect(categorise(base, ctx('INR'))?.reason).toBe('rule');
    expect(categorise(base, ctx('USD'))?.reason).not.toBe('rule');
  });

  it('keeps a rule without amounts for every currency', () => {
    const plain = rule({ match: { kind: 'rule', merchant: 'swiggy' }, categoryId: 'cat:food.eating_out' });
    expect(categorise(base, { rules: [plain], categories, homeCurrency: 'INR', currencyOf: () => 'USD' })?.reason).toBe('rule');
  });
});

describe('categorise (CAT-2 order)', () => {
  it('uses the dictionary when nothing else matches', () => {
    expect(categorise(base, { rules: [], categories })).toMatchObject({
      categoryId: 'cat:food.delivery',
      reason: 'dictionary',
      autoConfirm: true,
    });
  });

  it('lets a user rule win over the dictionary', () => {
    const rules = [rule({ match: { kind: 'rule', merchant: 'swiggy' }, categoryId: 'cat:food.lunch' })];
    expect(categorise(base, { rules, categories })).toMatchObject({ categoryId: 'cat:food.lunch', reason: 'rule', ruleId: 'r1' });
  });

  it('prefers the more specific rule', () => {
    const rules = [
      rule({ id: 'kw', match: { kind: 'rule', keyword: 'swig' }, categoryId: 'cat:food' }),
      rule({ id: 'vpa', match: { kind: 'rule', vpa: 'swiggy@axisbank' }, categoryId: 'cat:food.snacks' }),
    ];
    expect(categorise(base, { rules, categories })?.ruleId).toBe('vpa');
  });

  it('lets a merchant rule cover longer business names that start with it, never people', () => {
    const irctc = rule({ match: { kind: 'rule', merchant: 'irctc', direction: 'debit' }, categoryId: 'cat:transport' });
    const ctx = { categories, rules: [irctc] };
    const ticketing = { ...base, counterparty: 'IRCTC Ticketing', vpa: null };
    expect(categorise(ticketing, ctx)).toMatchObject({ categoryId: 'cat:transport', reason: 'rule', ruleId: 'r1' });
    expect(categorise({ ...ticketing, counterparty: 'IRC TC' }, ctx)).toMatchObject({ reason: 'rule' });
    // Whole words only, and spelling is never guessed.
    expect(categorise({ ...ticketing, counterparty: 'IRCTCX Tours' }, { categories, rules: [irctc] })?.reason).not.toBe('rule');
    expect(categorise({ ...ticketing, counterparty: 'IRTC' }, ctx)?.reason).not.toBe('rule');
    const ravi = rule({ match: { kind: 'rule', merchant: 'ravi' }, categoryId: 'cat:food' });
    expect(categorise({ ...base, counterparty: 'Ravi Kumar', vpa: null, payeeKind: 'person' }, { categories, rules: [ravi] })).toBeNull();
    expect(categorise({ ...base, counterparty: 'Ravi', vpa: null, payeeKind: 'person' }, { categories, rules: [ravi] })).toMatchObject({ reason: 'rule' });
  });

  it('goes by what the rule was made for, when it says (decision 0063)', () => {
    // Made from a shop the name check read as a person: still a business rule.
    const shop = rule({ match: { kind: 'rule', merchant: 'chai kings', payeeKind: 'business' }, categoryId: 'cat:food' });
    expect(categorise({ ...base, counterparty: 'Chai Kings Velachery', vpa: null, payeeKind: 'person' }, { categories, rules: [shop] })).toMatchObject({ reason: 'rule' });
    // Made for a person: a longer name is someone else, however it is read.
    const person = rule({ match: { kind: 'rule', merchant: 'lakshmi', payeeKind: 'person' }, categoryId: 'cat:food' });
    expect(categorise({ ...base, counterparty: 'Lakshmi Stores', vpa: null, payeeKind: 'business' }, { categories, rules: [person] })?.reason).not.toBe('rule');
  });

  it('matches a name the SMS cut short, for people and businesses alike', () => {
    const kadak = rule({ match: { kind: 'rule', merchant: 'abhinandan kadak', direction: 'debit', payeeKind: 'person' }, categoryId: 'cat:food' });
    const cut = { ...base, counterparty: 'ABHINANDAN KADA', vpa: null, payeeKind: 'person' as const };
    expect(categorise(cut, { categories, rules: [kadak] })).toMatchObject({ categoryId: 'cat:food', reason: 'rule', ruleId: 'r1', autoConfirm: true });
    // A rule made from the cut name also files the whole name.
    const cutRule = rule({ match: { kind: 'rule', merchant: 'abhinandan kada', payeeKind: 'person' }, categoryId: 'cat:food' });
    expect(categorise({ ...cut, counterparty: 'Abhinandan Kadak' }, { categories, rules: [cutRule] })).toMatchObject({ reason: 'rule' });
    // Short names never stand for longer ones.
    const ravi = rule({ match: { kind: 'rule', merchant: 'ravi kumar', payeeKind: 'person' }, categoryId: 'cat:food' });
    expect(categorise({ ...cut, counterparty: 'Ravi Kumarasamy' }, { categories, rules: [ravi] })).toBeNull();
    // A different name after the shared start is not a cut.
    expect(categorise({ ...cut, counterparty: 'Abhinandan Kadam' }, { categories, rules: [kadak] })).toBeNull();
  });

  it('leaves a cut name to the user when rules for it disagree', () => {
    const kadak = rule({ id: 'kadak', match: { kind: 'rule', merchant: 'abhinandan kadak' }, categoryId: 'cat:food' });
    const kadam = rule({ id: 'kadam', match: { kind: 'rule', merchant: 'abhinandan kadam' }, categoryId: 'cat:transport' });
    const cut = { ...base, counterparty: 'ABHINANDAN KADA', vpa: null, payeeKind: 'person' as const };
    expect(categorise(cut, { categories, rules: [kadak, kadam] })).toBeNull();
    // Same category: no doubt about where it goes.
    expect(categorise(cut, { categories, rules: [kadak, { ...kadam, categoryId: 'cat:food' }] })).toMatchObject({ categoryId: 'cat:food' });
    // A rule that matches the name whole still wins over a cut match.
    const exact = rule({ id: 'exact', match: { kind: 'rule', merchant: 'abhinandan kada' }, categoryId: 'cat:transport' });
    expect(categorise(cut, { categories, rules: [kadak, exact] })?.ruleId).toBe('exact');
  });

  it('prefers the rule with the longer merchant name when both match', () => {
    const short = rule({ id: 'short', match: { kind: 'rule', merchant: 'irctc' }, categoryId: 'cat:transport' });
    const long = rule({ id: 'long', match: { kind: 'rule', merchant: 'irctc ticketing' }, categoryId: 'cat:food' });
    const input = { ...base, counterparty: 'IRCTC Ticketing', vpa: null };
    expect(categorise(input, { categories, rules: [short, long] })?.ruleId).toBe('long');
    expect(categorise(input, { categories, rules: [long, short] })?.ruleId).toBe('long');
  });

  it('ignores paused rules and rules whose category was deleted', () => {
    const rules = [
      rule({ id: 'paused', status: 'paused', match: { kind: 'rule', merchant: 'swiggy' }, categoryId: 'cat:food.lunch' }),
      rule({ id: 'gone', match: { kind: 'rule', merchant: 'swiggy' }, categoryId: 'deleted' }),
    ];
    expect(categorise(base, { rules, categories })?.reason).toBe('dictionary');
  });

  it('matches a learned pattern on a person before the people check (CAT-4, CAT-8)', () => {
    const bus: CategoriseInput = {
      ...base,
      counterparty: 'MURUGAN S',
      vpa: '9876543210@ybl',
      amount: paise(2000),
      minuteOfDay: 8 * 60 + 40,
      weekday: 2,
      payeeKind: 'person',
    };
    expect(categorise(bus, { rules: [], categories })).toBeNull();
    const rules = [
      rule({
        id: 'bus',
        autoConfirm: false,
        categoryId: 'cat:transport.bus',
        match: {
          kind: 'pattern',
          direction: 'debit',
          minAmount: paise(1500),
          maxAmount: paise(2500),
          startMinute: 8 * 60,
          endMinute: 10 * 60,
          weekdays: [1, 2, 3, 4, 5],
          accountId: 'hdfc',
          payeeKind: 'person',
        },
      }),
    ];
    expect(categorise(bus, { rules, categories })).toMatchObject({ reason: 'pattern', confidence: 0.7, autoConfirm: false });
    expect(categorise({ ...bus, weekday: 0 }, { rules, categories })).toBeNull();
    expect(categorise({ ...bus, minuteOfDay: 11 * 60 }, { rules, categories })).toBeNull();
  });

  it('uses cached AI answers, sending unsure ones to review', () => {
    const input = { ...base, counterparty: 'SRI LAKSHMI TIFFINS', vpa: null };
    const decision = categorise(input, {
      rules: [],
      categories,
      knownMerchant: (m) => (m === 'sri lakshmi tiffins' ? { key: 'food.eating_out', confidence: 0.6, source: 'ai' } : null),
    });
    expect(decision).toMatchObject({ categoryId: 'cat:food.eating_out', reason: 'ai', autoConfirm: false });
  });

  it("does not file money going out under an income category", () => {
    expect(categorise({ ...base, counterparty: 'SALARY ADVANCE', vpa: null }, { rules: [], categories })).toBeNull();
  });
});

describe('ruleFromEntry (CAT-3)', () => {
  it('builds a merchant rule, or a UPI ID rule when there is no name', () => {
    expect(ruleFromEntry({ counterparty: 'Zomato Ltd', vpa: null, direction: 'debit' })).toEqual({ kind: 'rule', merchant: 'zomato', direction: 'debit' });
    expect(ruleFromEntry({ counterparty: null, vpa: 'Shop@YBL', direction: 'debit' })).toEqual({ kind: 'rule', vpa: 'shop@ybl', direction: 'debit' });
    expect(ruleFromEntry({ counterparty: null, vpa: null, direction: 'debit' })).toBeNull();
  });
});

describe('localTime', () => {
  it('uses the given time zone offset', () => {
    expect(localTime('2026-10-21T03:10:00.000Z', 330)).toEqual({ minuteOfDay: 8 * 60 + 40, weekday: 3 });
  });
});
