import { DEFAULT_CATEGORIES } from '@money-plant/categoriser';
import { describe, expect, it } from 'vitest';
import { models } from './main';
import { sampleDataset } from './sample';
import { score, summaryTable } from './score';

describe('sample set', () => {
  const dataset = sampleDataset();
  const keys = new Set(DEFAULT_CATEGORIES.map((c) => c.key));

  it('expects only categories the app starts with', () => {
    for (const m of dataset.merchants) expect(keys.has(m.expected), m.expected).toBe(true);
  });

  it('keeps most shops unknown to the dictionary, so they test the AI', () => {
    const unseen = dataset.merchants.filter((m) => !m.inDictionary).length;
    expect(unseen).toBeGreaterThanOrEqual(40);
  });

  it('sends no long digit runs, like a real categorise job', () => {
    for (const m of dataset.merchants) expect(`${m.item.label} ${m.item.vpa ?? ''}`).not.toMatch(/\d{6,}/);
  });
});

describe('score', () => {
  const dataset = sampleDataset();
  const [a, b, c] = dataset.merchants;

  it('counts parent matches, applied answers and applied mistakes', () => {
    const { score: s, misses } = score(
      'fake',
      [a!, b!, c!],
      [
        { merchant: a!.item.merchant, key: a!.expected, name: null, confidence: 0.95 },
        { merchant: b!.item.merchant, key: 'travel', name: null, confidence: 0.9 },
        { merchant: c!.item.merchant, key: null, name: null, confidence: 0.2 },
      ],
      3,
    );
    expect(s.parent).toBeCloseTo(1 / 3);
    expect(s.applied).toBeCloseTo(2 / 3);
    expect(s.appliedWrong).toBeCloseTo(1 / 2);
    expect(s.secondsPerMerchant).toBeCloseTo(1);
    expect(misses.map((m) => m.answer)).toEqual(['travel', 'unknown']);
  });

  it('prints a summary without shop names', () => {
    const { score: s } = score('fake', [a!], [], 0);
    const table = summaryTable('Test', [s]);
    expect(table).not.toContain(a!.item.label);
  });
});

describe('models', () => {
  it('leaves out a service whose keys are missing', () => {
    expect(models(['groq', 'cloudflare'], { GROQ_API_KEY: 'k' }).map((m) => m.name)).toEqual(['groq']);
    expect(models(['groq'], {})).toEqual([]);
  });
});
