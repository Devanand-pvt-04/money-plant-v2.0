import { describe, expect, it } from 'vitest';


import { entryQuestion, removedQuestion, wasThisYouQuestion, type EntryFacts } from './entry-question';
import { isWidgetTarget, widgetUri } from '../widgets/links';

const base: EntryFacts = {
  id: 'e1',
  kind: 'expense',
  direction: 'debit',
  amount: '₹450',
  payee: 'Zomato',
  person: false,
  category: { id: 'food', name: 'Food' },
  byAi: false,
  likeliest: [],
};
const link = (path: string) => `moneyplant://widget?open=${encodeURIComponent(path)}`;

describe('entryQuestion', () => {
  it('asks to confirm a known category', () => {
    expect(entryQuestion(base)).toEqual({
      title: '₹450 at Zomato',
      text: 'Food',
      tapUri: link('/transaction/e1'),
      actions: [
        { label: 'Looks right', answer: 'confirm' },
        { label: 'Change', uri: link('/transaction/e1?pick=1') },
        { label: 'Not mine', answer: 'remove' },
      ],
    });
  });

  it('marks an AI guess', () => {
    const q = entryQuestion({ ...base, byAi: true })!;
    expect([q.title, q.text]).toEqual(['₹450 at Zomato (AI guess)', 'Food?']);
  });

  it('offers the two likeliest categories when the category is not known', () => {
    const q = entryQuestion({
      ...base,
      category: null,
      payee: 'RAZ*PAYU',
      likeliest: [
        { id: 'food', name: 'Food' },
        { id: 'shop', name: 'Shopping' },
        { id: 'fuel', name: 'Fuel' },
      ],
    })!;
    expect(q.text).toBe('What was it?');
    expect(q.actions).toEqual([
      { label: 'Food', answer: 'category', categoryId: 'food' },
      { label: 'Shopping', answer: 'category', categoryId: 'shop' },
      { label: 'Choose', uri: link('/transaction/e1?pick=1') },
    ]);
  });

  it('asks what a payment to a person was', () => {
    const q = entryQuestion({ ...base, person: true, category: null, payee: 'Gobal', amount: '₹500' })!;
    expect(q.title).toBe('₹500 to Gobal');
    expect(q.actions.map((a) => a.label)).toEqual(['Lent', 'Split', 'Spent']);
    expect(q.actions.length).toBeLessThanOrEqual(3);
  });

  it('asks about money from a person, and skips transfers', () => {
    expect(entryQuestion({ ...base, kind: 'income', direction: 'credit', person: true, payee: 'Gobal' })!.title).toBe('₹450 from Gobal');
    expect(entryQuestion({ ...base, kind: 'transfer' })).toBeNull();
  });

  it('only links to screens a notification may open', async () => {
    const { widgetTargetOf } = await import('../widgets/links');
    for (const f of [base, { ...base, category: null }, { ...base, person: true }, { ...base, person: true, direction: 'credit' as const }]) {
      const q = entryQuestion(f)!;
      for (const uri of [q.tapUri, ...q.actions.flatMap((a) => ('uri' in a ? [a.uri] : []))]) expect(widgetTargetOf(uri)).not.toBeNull();
    }
  });
});

describe('HOME-7 questions (decision 0064)', () => {
  const facts = { id: 'e9', amount: '₹4,999', payee: 'XYZ STORE' };

  it('asks "Was this you?" with a remembered yes and a way to the rescue', () => {
    const q = wasThisYouQuestion(facts, 'You don’t usually pay at this hour.');
    expect(q.title).toBe('₹4,999 at XYZ STORE. Was this you?');
    expect(q.actions).toEqual([
      { label: 'Yes, me', answer: 'mine' },
      { label: 'No, get help', uri: widgetUri('/rescue/e9') },
    ]);
    expect(isWidgetTarget('/rescue/e9')).toBe(true);
  });

  it('offers the rescue after a one-tap remove', () => {
    const q = removedQuestion(facts);
    expect(q.tapUri).toBe(widgetUri('/rescue/e9'));
    expect(q.actions).toEqual([{ label: 'Get help', uri: widgetUri('/rescue/e9') }]);
  });
});
