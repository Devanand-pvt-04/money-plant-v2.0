import { describe, expect, it } from 'vitest';
import { checkDraft, draftRequest, lineAmounts, parseDraftPayload, runDraft } from '../../functions/ai-runner/draft.ts';
import type { Model } from '../../functions/ai-runner/model.ts';

const payload = {
  line: '640 biryani at paradise with P1 from A1 yesterday',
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
  amount: '640',
  direction: 'debit',
  date: '2026-12-14',
  payee: 'Paradise',
  key: 'food.eating_out',
  account: 'A1',
  people: ['P1'],
  paidBy: 'none',
  split: false,
};

describe('draft_entry job (AI-1)', () => {
  it('keeps only placeholders in the people and account lists, and drops long digit runs', () => {
    const parsed = parseDraftPayload({ ...payload, line: `${payload.line} ref 123456789` });
    expect(parsed.people).toEqual(['P1']);
    expect(parsed.line).not.toMatch(/\d{6,}/);
  });

  it('refuses a payload without a line, a date or categories', () => {
    expect(() => parseDraftPayload({ ...payload, line: '' })).toThrow('bad payload');
    expect(() => parseDraftPayload({ ...payload, today: 'tomorrow' })).toThrow('bad payload');
    expect(() => parseDraftPayload({ ...payload, categories: [] })).toThrow('bad payload');
  });

  it('limits keys, accounts and people to what the phone sent', () => {
    const schema = draftRequest(parseDraftPayload(payload)).schema as { properties: Record<string, { enum?: string[]; items?: { enum: string[] } }> };
    expect(schema.properties.key!.enum).toEqual(['food', 'food.eating_out', 'unknown']);
    expect(schema.properties.account!.enum).toEqual(['A1', 'none']);
    expect(schema.properties.people!.items!.enum).toEqual(['P1']);
  });

  it('keeps a good draft', () => {
    expect(checkDraft(parseDraftPayload(payload), good)).toEqual({ ...good, paidBy: null });
  });

  it('drops an amount the user did not type', () => {
    expect(checkDraft(parseDraftPayload(payload), { ...good, amount: '64' }).amount).toBeNull();
    expect(checkDraft(parseDraftPayload(payload), { ...good, amount: '640.00' }).amount).toBe('640.00');
  });

  it('drops a date the line does not name, a future date, or one too far back', () => {
    const plain = parseDraftPayload({ ...payload, line: '640 biryani' });
    expect(checkDraft(plain, { ...good, date: '2026-12-14' }).date).toBeNull();
    expect(checkDraft(plain, { ...good, date: '2026-12-15' }).date).toBe('2026-12-15');
    expect(checkDraft(parseDraftPayload(payload), { ...good, date: '2026-12-16' }).date).toBeNull();
    expect(checkDraft(parseDraftPayload(payload), { ...good, date: '2026-09-01' }).date).toBeNull();
  });

  it('drops made-up placeholders, keys and names', () => {
    const d = checkDraft(parseDraftPayload(payload), { ...good, key: 'travel', account: 'A9', people: ['P1', 'P7', 'Gobal'], paidBy: 'P3', payee: 'P1 and 9876543210' });
    expect(d).toMatchObject({ key: null, account: null, people: ['P1'], paidBy: null, payee: 'and' });
  });

  it('fails an answer with nothing usable, so the phone keeps its own reading', async () => {
    const model: Model = { name: 'fake', json: async () => ({ ...good, amount: '1', key: 'unknown', payee: '' }) };
    await expect(runDraft(model, payload)).rejects.toThrow('nothing usable');
  });

  it('reads amounts in a line', () => {
    expect(lineAmounts('₹1,200.50 and 2k and rs.99')).toEqual([1200.5, 2000, 99]);
    expect(lineAmounts('paid P1 from A2 for 12th')).toEqual([]);
  });
});
