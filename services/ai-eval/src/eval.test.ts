import { DEFAULT_CATEGORIES } from '@money-plant/categoriser';
import { describe, expect, it } from 'vitest';
import { parseExplainPayload } from '../../../supabase/functions/ai-runner/explain.ts';
import { parseAskPayload } from '../../../supabase/functions/ai-runner/ask.ts';
import { parseDraftPayload } from '../../../supabase/functions/ai-runner/draft.ts';
import { askCases, scoreAsk } from './ask-sample';
import { draftCases, scoreDrafts } from './draft-sample';
import { explainCases, scoreExplain } from './explain-sample';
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

describe('explain cases (AI-3)', () => {
  const cases = explainCases();
  const keys = new Set(DEFAULT_CATEGORIES.map((c) => c.key));

  it('expect only categories the app starts with, or "Not sure"', () => {
    for (const c of cases) if (c.expected) expect(keys.has(c.expected), c.expected).toBe(true);
    expect(cases.some((c) => c.expected === null)).toBe(true);
  });

  it('pass the runner\'s own payload check', () => {
    for (const c of cases) expect(() => parseExplainPayload(c.payload)).not.toThrow();
  });

  it('counts "Not sure" as right for an unplaceable payee, and a sure wrong answer as costly', () => {
    const placeable = cases.find((c) => c.expected === 'bills')!;
    const unplaceable = cases.find((c) => c.expected === null)!;
    const answer = (key: string | null, confidence: number) => ({ name: null, business: null, key, reason: null, confidence });
    const s = scoreExplain('fake', [placeable, unplaceable, placeable], [answer('bills', 0.9), answer('shopping', 0.4), answer('shopping', 0.8)], 3);
    expect(s.right).toBeCloseTo(2 / 3);
    expect(s.sureButWrong).toBeCloseTo(1 / 3);
  });
});

describe('draft cases (AI-1)', () => {
  const cases = draftCases();
  const keys = new Set(DEFAULT_CATEGORIES.map((c) => c.key));

  it('expect only categories the app starts with, and pass the runner\'s payload check', () => {
    for (const c of cases) {
      expect(keys.has(c.key), c.key).toBe(true);
      expect(() => parseDraftPayload(c.payload)).not.toThrow();
    }
  });

  it('send only placeholders, never names', () => {
    for (const c of cases) for (const t of [...c.payload.people, ...c.payload.accounts]) expect(t).toMatch(/^[PA]\d$/);
  });

  it('count a wrong field as costlier than an empty one', () => {
    const c = cases[0]!;
    const base = { amount: c.amount, direction: 'debit' as const, date: c.date, payee: null, key: c.key, account: null, people: [], paidBy: null, split: false };
    const s = scoreDrafts('fake', [c, c, c], [base, { ...base, key: null }, { ...base, amount: '64' }], 3);
    expect(s.allRight).toBeCloseTo(1 / 3);
    expect(s.wrongField).toBeCloseTo(1 / 3);
    expect(s.amountRight).toBeCloseTo(2 / 3);
  });
});

describe('ask cases (AI-2)', () => {
  const cases = askCases();
  const keys = new Set(DEFAULT_CATEGORIES.map((c) => c.key));

  it("expect only categories the app starts with, and pass the runner's payload check", () => {
    for (const c of cases) {
      if (c.expected.key) expect(keys.has(c.expected.key), c.expected.key).toBe(true);
      expect(() => parseAskPayload(c.payload)).not.toThrow();
    }
  });

  it('send only placeholders, never names', () => {
    for (const c of cases) for (const t of [...c.payload.people, ...c.payload.accounts]) expect(t).toMatch(/^[PA]\d$/);
  });

  it('count a refusal as right only when the question is not about entries', () => {
    const refuse = cases.find((c) => !c.expected.answerable)!;
    const swiggy = cases[0]!;
    const good = { answerable: true as const, from: '2026-11-09', to: null, flow: 'out' as const, categories: [], accounts: [], people: [], words: ['swiggy'], min: null, max: null, measure: 'total' as const, groupBy: 'none' as const, afford: null };
    const s = scoreAsk('fake', [refuse, swiggy, swiggy], [{ answerable: false }, good, { answerable: false }], 3);
    expect(s.allRight).toBeCloseTo(2 / 3);
    expect(s.answerableRight).toBeCloseTo(2 / 3);
    expect(s.datesRight).toBeCloseTo(1 / 2);
  });
});
