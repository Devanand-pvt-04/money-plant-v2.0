import { describe, expect, it } from 'vitest';
import { checkExplainAnswer, explainRequest, parseExplainPayload, runExplain } from '../../functions/ai-runner/explain.ts';
import type { JsonRequest, Model } from '../../functions/ai-runner/model.ts';

const payload = {
  item: { merchant: 'raz payu', label: 'RAZ*PAYU 8821345 BLR', vpa: null, amountBand: '₹500 to ₹2,000', timeOfDay: 'night', direction: 'debit' as const },
  categories: [
    { key: 'shopping', name: 'Shopping' },
    { key: 'bills', name: 'Bills' },
  ],
};

const fakeModel = (answer: unknown): Model & { asked: JsonRequest[] } => {
  const asked: JsonRequest[] = [];
  return {
    name: 'fake',
    asked,
    json: async (request) => {
      asked.push(request);
      return answer;
    },
  };
};

describe('explain job (AI-3)', () => {
  it('cleans the payee like a categorise job: no long digit runs reach the model', () => {
    const parsed = parseExplainPayload(payload);
    expect(parsed.item.label).toBe('RAZ*PAYU BLR');
    const request = explainRequest(parsed);
    expect(JSON.stringify(request.messages)).not.toMatch(/\d{6,}/);
  });

  it('refuses a payload without an item or categories', () => {
    expect(() => parseExplainPayload({ categories: payload.categories })).toThrow('bad payload');
    expect(() => parseExplainPayload({ item: payload.item, categories: [] })).toThrow('bad payload');
    expect(() => parseExplainPayload(null)).toThrow('bad payload');
  });

  it('limits the key to the listed categories plus unknown', () => {
    const request = explainRequest(parseExplainPayload(payload));
    const key = (request.schema as { properties: { key: { enum: string[] } } }).properties.key;
    expect(key.enum).toEqual(['shopping', 'bills', 'unknown']);
  });

  it('keeps a good answer, trimmed', () => {
    const result = checkExplainAnswer(parseExplainPayload(payload), {
      name: ' Dukaan ',
      business: 'online store',
      key: 'shopping',
      reason: 'RAZ* is Razorpay, a payment gateway used by small online shops.',
      confidence: 0.7,
    });
    expect(result).toEqual({
      name: 'Dukaan',
      business: 'online store',
      key: 'shopping',
      reason: 'RAZ* is Razorpay, a payment gateway used by small online shops.',
      confidence: 0.7,
    });
  });

  it('turns an unknown or made-up key into "don\'t know": no key, no name, no confidence', () => {
    for (const key of ['unknown', 'groceries']) {
      const result = checkExplainAnswer(parseExplainPayload(payload), { name: 'Somebody', business: 'shop', key, reason: 'Unclear.', confidence: 0.95 });
      expect(result.key).toBeNull();
      expect(result.name).toBeNull();
      expect(result.confidence).toBe(0);
    }
  });

  it('drops links and long digit runs from what the model wrote, and clamps confidence', () => {
    const result = checkExplainAnswer(parseExplainPayload(payload), {
      name: 'Shop 9876543210',
      business: 'see https://example.com',
      key: 'bills',
      reason: 'Call 9876543210 or visit www.example.com for details',
      confidence: 4,
    });
    expect(result.name).toBe('Shop');
    expect(result.business).toBe('see');
    expect(result.reason).not.toMatch(/\d{6,}|example/);
    expect(result.confidence).toBe(1);
  });

  it('refuses an answer that is not an object', async () => {
    await expect(runExplain(fakeModel('Razorpay'), payload)).rejects.toThrow('not an object');
  });

  it('runs end to end through the model', async () => {
    const model = fakeModel({ name: 'MSEB', business: 'electricity board', key: 'bills', reason: 'BILLDESK collects power bills.', confidence: 0.9 });
    const result = await runExplain(model, payload);
    expect(result.key).toBe('bills');
    expect(model.asked[0]!.name).toBe('explain');
  });
});
