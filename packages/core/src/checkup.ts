/**
 * NW-8 (decision 0064): the money check-up. A score out of 100 from six
 * checks, each worked out from plain sums over the ledger. Never a credit
 * score: it says nothing about what a lender thinks.
 *
 * Amounts are minor units of the home currency. Ratios are plain numbers
 * (never amounts), so floating point is fine for them.
 */

export type CheckKey = 'emergency' | 'savings' | 'cards' | 'debt' | 'insurance' | 'budgets';

/** What the checks need, gathered on the phone. A null means no data yet. */
export interface CheckupFacts {
  /** Bank, cash, wallets and deposits now. */
  liquid: number | null;
  /** Average monthly spending over the last three full months (spending categories, open disputes left out). */
  monthlySpend: number | null;
  /** Average monthly income over the same months. */
  monthlyIncome: number | null;
  /** What cards with a limit owe now, and their limits added up. */
  cards: { owed: number; limit: number } | null;
  /** Average monthly payments into loans over the same months. */
  monthlyDebt: number | null;
  /** The two insurance answers; null while unanswered. */
  insurance: { health: boolean | null; term: boolean | null };
  /** Last month's budgets: how many there were and how many stayed within. */
  budgets: { kept: number; total: number } | null;
}

export interface Check {
  key: CheckKey;
  title: string;
  /** The check's own number: months, a share (0.25 = 25%) or a count. Null when there is no data. */
  value: number | null;
  /** 0 to 100, or null when there is no data. */
  points: number | null;
  /** The number in words, such as "3.2 months" or "25%". */
  shown: string | null;
  aim: string;
  why: string;
  step: string;
}

/** The thresholds, each with the reason shown on the page. One table, no hidden maths. */
export const CHECKUP_AIMS = {
  emergency: { full: 6, none: 0 },
  savings: { full: 0.2, none: 0 },
  cards: { full: 0.3, none: 0.9 },
  debt: { full: 0.3, none: 0.6 },
} as const;

/** Fewer checks with data than this, and there is no score yet. */
export const CHECKUP_MIN_CHECKS = 3;

const clamp = (n: number) => Math.max(0, Math.min(100, n));

/** Points on a straight line from `none` (0) to `full` (100); works both ways round. */
export function linearPoints(value: number, full: number, none: number): number {
  if (full === none) return value >= full ? 100 : 0;
  return clamp(Math.round(((value - none) / (full - none)) * 100));
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

function months(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return `${rounded} ${rounded === 1 ? 'month' : 'months'}`;
}

function emergency(f: CheckupFacts): Check {
  const base = {
    key: 'emergency' as const,
    title: 'Emergency money',
    aim: `${CHECKUP_AIMS.emergency.full} months of spending`,
    why: 'A job loss or a hospital bill is easier with months of spending in the bank. Funds and shares can fall just when you need them, so they are not counted.',
  };
  if (f.liquid === null || f.monthlySpend === null || f.monthlySpend <= 0) {
    return { ...base, value: null, points: null, shown: null, step: 'Spend with the app for a month to see this.' };
  }
  const value = Math.max(0, f.liquid) / f.monthlySpend;
  const points = linearPoints(value, CHECKUP_AIMS.emergency.full, CHECKUP_AIMS.emergency.none);
  const step =
    points >= 100
      ? 'Keep it there. Money beyond this can work harder in a deposit or a fund.'
      : 'Set aside a little every payday in a separate savings account or a sweep deposit until it covers six months.';
  return { ...base, value, points, shown: months(value), step };
}

function savings(f: CheckupFacts): Check {
  const base = {
    key: 'savings' as const,
    title: 'Savings rate',
    aim: `${pct(CHECKUP_AIMS.savings.full)} of income or more`,
    why: 'What you keep each month is what builds everything else: the emergency money, the goals and the investments.',
  };
  if (f.monthlyIncome === null || f.monthlyIncome <= 0 || f.monthlySpend === null) {
    return { ...base, value: null, points: null, shown: null, step: 'File your salary or other income under an income category to see this.' };
  }
  const value = (f.monthlyIncome - f.monthlySpend) / f.monthlyIncome;
  const points = linearPoints(value, CHECKUP_AIMS.savings.full, CHECKUP_AIMS.savings.none);
  const step =
    points >= 100
      ? 'Good. Put the payday plan to work so what you keep has a job.'
      : 'Pick the category that grew most in the month review and set a budget a little under its usual.';
  return { ...base, value, points, shown: pct(value), step };
}

function cards(f: CheckupFacts): Check {
  const base = {
    key: 'cards' as const,
    title: 'Card use',
    aim: `${pct(CHECKUP_AIMS.cards.full)} of card limits or less`,
    why: 'Using most of a card limit costs interest if the bill is not paid in full, and lenders read it as stretched.',
  };
  if (!f.cards || f.cards.limit <= 0) {
    return { ...base, value: null, points: null, shown: null, step: 'Add a credit limit on your card to see this. No card counts as no data.' };
  }
  const value = Math.max(0, f.cards.owed) / f.cards.limit;
  const points = linearPoints(value, CHECKUP_AIMS.cards.full, CHECKUP_AIMS.cards.none);
  const step = points >= 100 ? 'Keep paying the full bill by the due date.' : 'Pay part of the card bill before the statement date, so less of the limit shows as used.';
  return { ...base, value, points, shown: pct(value), step };
}

function debt(f: CheckupFacts): Check {
  const base = {
    key: 'debt' as const,
    title: 'Debt payments',
    aim: `${pct(CHECKUP_AIMS.debt.full)} of income or less`,
    why: 'Loan payments come first every month. When they take a big share of income, little is left for anything else.',
  };
  if (f.monthlyIncome === null || f.monthlyIncome <= 0 || f.monthlyDebt === null) {
    return { ...base, value: null, points: null, shown: null, step: 'File your income under an income category to see this.' };
  }
  const value = Math.max(0, f.monthlyDebt) / f.monthlyIncome;
  const points = linearPoints(value, CHECKUP_AIMS.debt.full, CHECKUP_AIMS.debt.none);
  const step = points >= 100 ? 'Fine. Think twice before a new EMI pushes this past 30%.' : 'Pay off the loan with the highest interest first, and avoid a new EMI until this falls.';
  return { ...base, value, points, shown: pct(value), step };
}

function insurance(f: CheckupFacts): Check {
  const base = {
    key: 'insurance' as const,
    title: 'Insurance',
    aim: 'Health cover, and term cover if someone depends on your income',
    why: 'One hospital stay can undo years of saving. Term cover keeps your family going if your income stops.',
  };
  const { health, term } = f.insurance;
  if (health === null && term === null) {
    return { ...base, value: null, points: null, shown: null, step: 'Answer the two questions below.' };
  }
  const answers = [health, term].filter((a): a is boolean => a !== null);
  const yes = answers.filter(Boolean).length;
  const points = Math.round((yes / answers.length) * 100);
  const step =
    health === false
      ? 'Get a health cover of your own, even if work gives you one: it stays when you change jobs.'
      : term === false
        ? 'Look at a pure term plan of about ten times your yearly income.'
        : health === null || term === null
          ? 'Answer the other question too.'
          : 'Covered. Check the amounts once a year.';
  return { ...base, value: yes, points, shown: answers.length === 2 ? `${yes} of 2` : `${yes} of 1 answered`, step };
}

function budgets(f: CheckupFacts): Check {
  const base = {
    key: 'budgets' as const,
    title: 'Budgets kept',
    aim: 'Every budget last month',
    why: 'A budget only helps when it is kept. Ones that keep going over are a sign the amount is wrong or the spending is.',
  };
  if (!f.budgets || f.budgets.total === 0) {
    return { ...base, value: null, points: null, shown: null, step: 'Set a budget or two in Budgets to see this.' };
  }
  const value = f.budgets.kept / f.budgets.total;
  const points = Math.round(value * 100);
  const step = points >= 100 ? 'All kept. Try lowering the one with most left over.' : 'Look at the budgets that went over in the month review: lower the spending, or raise the budget to what is real.';
  return { ...base, value, points, shown: `${f.budgets.kept} of ${f.budgets.total}`, step };
}

export interface Checkup {
  checks: Check[];
  /** 0 to 100, or null with fewer than CHECKUP_MIN_CHECKS checks with data. */
  score: number | null;
  /** The lowest check with data, below full marks. */
  fixFirst: Check | null;
}

export function moneyCheckup(facts: CheckupFacts): Checkup {
  const checks = [emergency(facts), savings(facts), cards(facts), debt(facts), insurance(facts), budgets(facts)];
  const scored = checks.filter((c) => c.points !== null);
  const score = scored.length >= CHECKUP_MIN_CHECKS ? Math.round(scored.reduce((s, c) => s + c.points!, 0) / scored.length) : null;
  const below = scored.filter((c) => c.points! < 100);
  // The first lowest in the table's order wins a tie.
  const fixFirst = below.reduce<Check | null>((low, c) => (low === null || c.points! < low.points! ? c : low), null);
  return { checks, score, fixFirst };
}

/** A word for the score, never a grade from a lender. */
export function scoreWord(score: number): string {
  if (score >= 80) return 'Strong';
  if (score >= 60) return 'Steady';
  if (score >= 40) return 'Needs work';
  return 'Start here';
}
