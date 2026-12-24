import { DEFAULT_CATEGORIES, parentKey } from '@money-plant/categoriser';
import type { AskPayload, AskResult } from '../../../supabase/functions/ai-runner/ask.ts';

/** Today in every case, so dates can be checked. A Tuesday. */
export const ASK_TODAY = '2026-12-15';

interface Expected {
  answerable: boolean;
  /** The start date, and how many days off is still right (festivals move). Null: no start. */
  from?: [day: string | null, slack: number];
  /** Category checked at the parent level. */
  key?: string;
  words?: string[];
  measure?: string;
  groupBy?: string;
  people?: string[];
  accounts?: string[];
  min?: string;
  /** HOME-6 afford questions: the price, the day (with slack) and monthly parts. */
  afford?: { amount: string | null; date: [day: string, slack: number] | null; parts: number | null };
}

/**
 * Made-up questions of the kind the phone can't read alone (AI-2), already
 * masked as the phone sends them. Only the fields named are checked.
 */
const ASK_SAMPLE: readonly [question: string, people: string[], accounts: string[], expected: Expected][] = [
  ['What did I spend on Swiggy since Diwali?', [], [], { answerable: true, from: ['2026-11-08', 3], words: ['swiggy'], measure: 'total' }],
  ['how much on eating out with P1 last month', ['P1'], [], { answerable: true, from: ['2026-11-01', 0], key: 'food', people: ['P1'] }],
  ['how many times did I take an uber in november', [], [], { answerable: true, from: ['2026-11-01', 0], words: ['uber'], measure: 'count' }],
  ['what do I usually spend on vegetables and groceries in a month', [], [], { answerable: true, key: 'food', measure: 'average' }],
  ['which shops did I spend the most at this year', [], [], { answerable: true, from: ['2026-01-01', 0], groupBy: 'payee' }],
  ['how much petrol did I put on A1 since october', [], ['A1'], { answerable: true, from: ['2026-10-01', 0], key: 'transport', accounts: ['A1'] }],
  ['Should I buy a car?', [], [], { answerable: false }],
  ['big spends over 5000 since christmas last year', [], [], { answerable: true, from: ['2025-12-25', 1], min: '5000' }],
  ['medicines over the past 3 months month by month', [], [], { answerable: true, key: 'health', groupBy: 'month' }],
  ['what is the weather in Chennai today', [], [], { answerable: false }],
  ['can I afford a new phone for 24k around pongal in 3 parts', [], [], { answerable: true, afford: { amount: '24000', date: ['2027-01-14', 2], parts: 3 } }],
  ['can i afford a 45,000 trip to goa in march', [], [], { answerable: true, afford: { amount: '45000', date: ['2027-03-01', 30], parts: null } }],
  ['can I afford a 1500 dinner this saturday', [], [], { answerable: true, afford: { amount: '1500', date: ['2026-12-19', 0], parts: null } }],
];

export interface AskCase {
  payload: AskPayload;
  expected: Expected;
}

export function askCases(): AskCase[] {
  const categories = DEFAULT_CATEGORIES.map((c) => ({ key: c.key, name: c.name }));
  return ASK_SAMPLE.map(([question, people, accounts, expected]) => ({
    payload: { question, people, accounts, categories, today: ASK_TODAY, currency: 'INR' },
    expected,
  }));
}

export interface AskScore {
  model: string;
  cases: number;
  /** Every field checked is right. */
  allRight: number;
  /** Answered "not about your entries" when it was, and only then. */
  answerableRight: number;
  datesRight: number;
  secondsPerCase: number;
}

const top = (key: string) => parentKey(key) ?? key;
const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function scoreAsk(model: string, cases: readonly AskCase[], answers: readonly (AskResult | null)[], seconds: number): AskScore {
  let all = 0;
  let answerable = 0;
  let dated = 0;
  let withDates = 0;
  cases.forEach((c, i) => {
    const a = answers[i] ?? null;
    const e = c.expected;
    const answerableOk = a !== null && a.answerable === e.answerable;
    if (answerableOk) answerable++;
    if (e.from) withDates++;
    if (!answerableOk || !a?.answerable) {
      if (answerableOk) all++;
      return;
    }
    const fromOk = !e.from || (e.from[0] === null ? a.from === null : a.from !== null && days(a.from, e.from[0]) <= e.from[1]);
    if (e.from && fromOk) dated++;
    const ok =
      fromOk &&
      (!e.key || a.categories.some((k) => top(k) === e.key)) &&
      (!e.words || same(a.words, e.words)) &&
      (!e.measure || a.measure === e.measure) &&
      (!e.groupBy || a.groupBy === e.groupBy) &&
      (!e.people || same(a.people, e.people)) &&
      (!e.accounts || same(a.accounts, e.accounts)) &&
      (!e.min || a.min === e.min) &&
      (!e.afford ||
        (a.afford !== null &&
          a.afford.amount === e.afford.amount &&
          a.afford.parts === e.afford.parts &&
          (e.afford.date === null ? a.afford.date === null : a.afford.date !== null && days(a.afford.date, e.afford.date[0]) <= e.afford.date[1])));
    if (ok) all++;
  });
  const n = cases.length || 1;
  return { model, cases: cases.length, allRight: all / n, answerableRight: answerable / n, datesRight: dated / (withDates || 1), secondsPerCase: seconds / n };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function askTable(scores: readonly AskScore[]): string {
  return [
    '### "Ask your money" (AI-2) on questions',
    '',
    '| Model | Questions | All right | Knew what to refuse | Dates right | Time per question |',
    '| --- | --- | --- | --- | --- | --- |',
    ...scores.map((s) => `| ${s.model} | ${s.cases} | ${pct(s.allRight)} | ${pct(s.answerableRight)} | ${pct(s.datesRight)} | ${s.secondsPerCase.toFixed(1)} s |`),
  ].join('\n');
}
