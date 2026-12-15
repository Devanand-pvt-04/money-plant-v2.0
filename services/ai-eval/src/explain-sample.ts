import { DEFAULT_CATEGORIES, normaliseMerchant, parentKey } from '@money-plant/categoriser';
import type { ExplainPayload, ExplainResult } from '../../../supabase/functions/ai-runner/explain.ts';

/** At or above this the phone shows the answer as a guess it can use; below, "Not sure" (decision 0051). */
export const SURE_AT = 0.6;

/**
 * Made-up cryptic payees of the kind people ask "What is this?" about (AI-3):
 * gateway codes, legal names and short forms. A null expectation is a payee
 * nobody could place, where the right answer is "Not sure".
 */
const EXPLAIN_SAMPLE: readonly [label: string, amountBand: string, timeOfDay: string, expected: string | null][] = [
  ['RAZ*DUKAAN BLR', '₹500 to ₹2,000', 'night', 'shopping'],
  ['BILLDESK*MSEB', '₹500 to ₹2,000', 'morning', 'bills'],
  ['PAYU*KERALA STATE ELEC', '₹500 to ₹2,000', 'morning', 'bills'],
  ['BESCOM BANGALORE', '₹500 to ₹2,000', 'morning', 'bills'],
  ['PYU*SWIGGY', '₹100 to ₹500', 'night', 'food'],
  ['BBNOW INSTANT', '₹500 to ₹2,000', 'evening', 'food.groceries'],
  ['NYKAA E RETAIL PVT LTD', '₹500 to ₹2,000', 'night', 'shopping'],
  ['GOOGLE *YOUTUBEPREMIUM', '₹100 to ₹500', 'night', 'entertainment'],
  ['APOLLO PHARMACIES LTD', '₹100 to ₹500', 'evening', 'health'],
  ['CCAVENUE*ZOOMCAR', '₹2,000 to ₹10,000', 'morning', 'travel'],
  ['SRI SAI ENTERPRISES', '₹500 to ₹2,000', 'afternoon', null],
  ['MNS TRADING CO', '₹100 to ₹500', 'afternoon', null],
];

export interface ExplainCase {
  payload: ExplainPayload;
  expected: string | null;
}

export function explainCases(): ExplainCase[] {
  const categories = DEFAULT_CATEGORIES.map((c) => ({ key: c.key, name: c.name }));
  return EXPLAIN_SAMPLE.map(([label, amountBand, timeOfDay, expected]) => ({
    payload: { item: { merchant: normaliseMerchant(label), label, vpa: null, amountBand, timeOfDay, direction: 'debit' }, categories },
    expected,
  }));
}

export interface ExplainScore {
  model: string;
  cases: number;
  /** A placeable payee answered sure in the right parent, or an unplaceable one answered "Not sure". */
  right: number;
  /** Answered sure, in the wrong parent or for a payee nobody could place: what costs the user. */
  sureButWrong: number;
  secondsPerCase: number;
}

const top = (key: string) => parentKey(key) ?? key;

export function scoreExplain(model: string, cases: readonly ExplainCase[], answers: readonly (ExplainResult | null)[], seconds: number): ExplainScore {
  let right = 0;
  let sureButWrong = 0;
  cases.forEach((c, i) => {
    const answer = answers[i] ?? null;
    const sure = answer !== null && answer.key !== null && answer.confidence >= SURE_AT;
    const parentRight = sure && c.expected !== null && top(answer!.key!) === top(c.expected);
    if (c.expected === null ? !sure : parentRight) right++;
    if (sure && !parentRight) sureButWrong++;
  });
  const n = cases.length || 1;
  return { model, cases: cases.length, right: right / n, sureButWrong: sureButWrong / n, secondsPerCase: seconds / n };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function explainTable(scores: readonly ExplainScore[]): string {
  return [
    '### "What is this?" (AI-3) on cryptic payees',
    '',
    `| Model | Payees | Right | Sure (≥ ${SURE_AT}) but wrong | Time per payee |`,
    '| --- | --- | --- | --- | --- |',
    ...scores.map((s) => `| ${s.model} | ${s.cases} | ${pct(s.right)} | ${pct(s.sureButWrong)} | ${s.secondsPerCase.toFixed(1)} s |`),
  ].join('\n');
}
