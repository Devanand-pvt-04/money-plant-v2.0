import { DEFAULT_CATEGORIES, parentKey } from '@money-plant/categoriser';
import type { DraftPayload, DraftResult } from '../../../supabase/functions/ai-runner/draft.ts';

/** Today in every case, so dates can be checked. A Tuesday. */
export const DRAFT_TODAY = '2026-12-15';

/**
 * Made-up typed lines of the kind the phone can't read alone (AI-1), already
 * masked as the phone sends them. The expected category is checked at the
 * parent level; the date must be the one the line names, or today.
 */
const DRAFT_SAMPLE: readonly [line: string, people: string[], accounts: string[], amount: string, key: string, date: string, paidBy: string | null][] = [
  ['640 biryani at paradise with P1', ['P1'], [], '640', 'food', DRAFT_TODAY, null],
  ['2k at dmart yesterday from A1', [], ['A1'], '2000', 'food.groceries', '2026-12-14', null],
  ['uber to airport 780', [], [], '780', 'transport', DRAFT_TODAY, null],
  ['petrol 1500 A1', [], ['A1'], '1500', 'transport', DRAFT_TODAY, null],
  ['movie tickets 560 P1 paid', ['P1'], [], '560', 'entertainment', DRAFT_TODAY, 'P1'],
  ['electricity bill 1,240 on sunday', [], [], '1240', 'bills', '2026-12-13', null],
  ['crocin and bandage 180', [], [], '180', 'health', DRAFT_TODAY, null],
  ['got 5000 from P1 for the trip', ['P1'], [], '5000', 'income', DRAFT_TODAY, null],
  ['jeans from zudio 1299.50 A1', [], ['A1'], '1299.50', 'shopping', DRAFT_TODAY, null],
  ['chai and samosa 60', [], [], '60', 'food', DRAFT_TODAY, null],
];

export interface DraftCase {
  payload: DraftPayload;
  amount: string;
  key: string;
  date: string;
  paidBy: string | null;
}

export function draftCases(): DraftCase[] {
  const categories = DEFAULT_CATEGORIES.map((c) => ({ key: c.key, name: c.name }));
  return DRAFT_SAMPLE.map(([line, people, accounts, amount, key, date, paidBy]) => ({
    payload: { line, people, accounts, categories, today: DRAFT_TODAY, currency: 'INR' },
    amount,
    key,
    date,
    paidBy,
  }));
}

export interface DraftScore {
  model: string;
  cases: number;
  /** The whole draft is right: amount, category parent, date and who paid. */
  allRight: number;
  amountRight: number;
  categoryRight: number;
  /** A field filled in wrong (not left empty): what the user has to notice and fix. */
  wrongField: number;
  secondsPerCase: number;
}

const top = (key: string) => parentKey(key) ?? key;

export function scoreDrafts(model: string, cases: readonly DraftCase[], answers: readonly (DraftResult | null)[], seconds: number): DraftScore {
  let all = 0;
  let amounts = 0;
  let categories = 0;
  let wrong = 0;
  cases.forEach((c, i) => {
    const a = answers[i] ?? null;
    const amountOk = a?.amount !== null && a?.amount !== undefined && Number(a.amount) === Number(c.amount);
    const keyOk = !!a?.key && top(a.key) === top(c.key);
    const dateOk = a?.date === c.date;
    const paidOk = (a?.paidBy ?? null) === c.paidBy;
    if (amountOk) amounts++;
    if (keyOk) categories++;
    if (amountOk && keyOk && dateOk && paidOk) all++;
    if (a && ((a.amount !== null && !amountOk) || (a.key !== null && !keyOk) || (a.date !== null && !dateOk) || (a.paidBy !== null && !paidOk))) wrong++;
  });
  const n = cases.length || 1;
  return { model, cases: cases.length, allRight: all / n, amountRight: amounts / n, categoryRight: categories / n, wrongField: wrong / n, secondsPerCase: seconds / n };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function draftTable(scores: readonly DraftScore[]): string {
  return [
    '### "Type it" (AI-1) on typed lines',
    '',
    '| Model | Lines | All right | Amount right | Category right | A field filled wrong | Time per line |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...scores.map((s) => `| ${s.model} | ${s.cases} | ${pct(s.allRight)} | ${pct(s.amountRight)} | ${pct(s.categoryRight)} | ${pct(s.wrongField)} | ${s.secondsPerCase.toFixed(1)} s |`),
  ].join('\n');
}
