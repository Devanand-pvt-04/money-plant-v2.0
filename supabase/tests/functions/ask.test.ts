import { describe, expect, it } from 'vitest';
import { askRequest, checkAsk, parseAskPayload, runAsk } from '../../functions/ai-runner/ask.ts';
import type { Model } from '../../functions/ai-runner/model.ts';

const payload = {
  question: 'What did I spend on Swiggy over 300 with P1 on A1 since Diwali?',
  people: ['P1', 'Gobal'],
  accounts: ['A1'],
  categories: [
    { key: 'food', name: 'Food' },
    { key: 'food.eating_out', name: 'Eating out' },
  ],
  today: '2026-12-15',
  currency: 'INR',
};

const good = {
  answerable: true,
  from: '2026-11-08',
  to: '2026-12-15',
  flow: 'out',
  categories: ['food.eating_out'],
  accounts: ['A1'],
  people: ['P1'],
  words: ['Swiggy'],
  min: '300',
  max: '',
  measure: 'total',
  groupBy: 'none',
};

describe('ask job (AI-2)', () => {
  it('keeps only placeholders and drops long digit runs from the question', () => {
    const parsed = parseAskPayload({ ...payload, question: `${payload.question} 9876543210` });
    expect(parsed.people).toEqual(['P1']);
    expect(parsed.question).not.toMatch(/\d{6,}/);
  });

  it('refuses a payload without a question, a date or categories', () => {
    expect(() => parseAskPayload({ ...payload, question: ' ' })).toThrow('bad payload');
    expect(() => parseAskPayload({ ...payload, today: 'today' })).toThrow('bad payload');
    expect(() => parseAskPayload({ ...payload, categories: [] })).toThrow('bad payload');
  });

  it('asks for a query, never for an amount, with the placeholders and keys as the only choices', () => {
    const request = askRequest(parseAskPayload(payload));
    const props = (request.schema as { properties: Record<string, { items?: { enum?: string[] } }> }).properties;
    expect(props.categories!.items!.enum).toEqual(['food', 'food.eating_out']);
    expect(props.people!.items!.enum).toEqual(['P1']);
    expect(request.messages[1]!.content).toContain('Question: What did I spend on Swiggy');
    expect(request.messages[0]!.content).toContain('never give amounts');
  });

  it('passes a good query, with payee words in lower case', () => {
    expect(checkAsk(parseAskPayload(payload), good)).toEqual({ ...good, words: ['swiggy'], max: null, afford: null });
  });

  it('passes "not about your entries" as an answer, not a failure', () => {
    expect(checkAsk(parseAskPayload(payload), { ...good, answerable: false })).toEqual({ answerable: false });
  });

  it('drops dates in the future, too far back, or the wrong way round, and clips the end to today', () => {
    const p = parseAskPayload(payload);
    expect(checkAsk(p, { ...good, from: '2026-12-20' })).toMatchObject({ from: null });
    expect(checkAsk(p, { ...good, to: '2027-01-31' })).toMatchObject({ to: '2026-12-15' });
    expect(checkAsk(p, { ...good, from: '2010-01-01' })).toMatchObject({ from: null });
    expect(checkAsk(p, { ...good, from: '2026-12-10', to: '2026-12-01' })).toMatchObject({ from: null, to: null });
    expect(checkAsk(p, { ...good, from: '2026-02-30' })).toMatchObject({ from: null });
    expect(checkAsk(p, { ...good, from: '' })).toMatchObject({ from: null });
  });

  it('keeps only amounts the question holds, placeholders and keys it was sent, and words the user typed', () => {
    const p = parseAskPayload(payload);
    expect(checkAsk(p, { ...good, min: '3000' })).toMatchObject({ min: null });
    expect(checkAsk(p, { ...good, min: '1' })).toMatchObject({ min: null });
    expect(checkAsk(p, { ...good, people: ['P1', 'P7', 'Gobal'], accounts: ['A2'], categories: ['travel', 'food'] })).toMatchObject({
      people: ['P1'],
      accounts: [],
      categories: ['food'],
    });
    expect(checkAsk(p, { ...good, words: ['Zomato', 'swiggy', 'p1', '300', 'x'] })).toMatchObject({ words: ['swiggy'] });
  });

  it('falls back to a total over no groups when the measure or grouping is unknown', () => {
    expect(checkAsk(parseAskPayload(payload), { ...good, measure: 'median', groupBy: 'week', flow: 'sideways' })).toMatchObject({
      measure: 'total',
      groupBy: 'none',
      flow: 'out',
    });
  });

  it('fails an answer that is not an object', async () => {
    const model: Model = { name: 'fake', json: async () => null };
    await expect(runAsk(model, payload)).rejects.toThrow('not an object');
  });
});

describe('afford questions on the ask job (HOME-6)', () => {
  const afford = parseAskPayload({ ...payload, question: 'can I afford a new phone for 24k around pongal in 3 parts' });
  const reading = { ...good, answerable: false, afford: true, afford_amount: '24000', afford_date: '2027-01-14', afford_parts: '3' };

  it('asks for the price, day and parts', () => {
    const props = (askRequest(afford).schema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(['afford', 'afford_amount', 'afford_date', 'afford_parts']));
  });

  it('keeps a reading the question holds, even when the search part is not answerable', () => {
    const result = checkAsk(afford, reading);
    expect(result.answerable).toBe(true);
    expect(result.answerable && result.afford).toEqual({ amount: '24000', date: '2027-01-14', parts: 3 });
  });

  it('drops an amount, a day or parts the question does not hold', () => {
    const result = checkAsk(afford, { ...reading, afford_amount: '25000', afford_date: '2026-12-01', afford_parts: '6' });
    expect(result.answerable && result.afford).toEqual({ amount: null, date: null, parts: null });
    const far = checkAsk(afford, { ...reading, afford_date: '2028-06-01' });
    expect(far.answerable && far.afford?.date).toBeNull();
  });

  it('leaves afford out of ordinary questions', () => {
    const result = checkAsk(parseAskPayload(payload), { ...good, afford: false, afford_amount: '', afford_date: '', afford_parts: '' });
    expect(result.answerable && result.afford).toBeNull();
  });
});
