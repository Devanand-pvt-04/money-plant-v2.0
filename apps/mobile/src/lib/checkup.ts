import { useSyncExternalStore } from 'react';
import { and, eq, gt, gte, inArray, isNull, lt, notInArray } from 'drizzle-orm';
import {
  CHECKUP_AIMS,
  addMonths,
  monthBounds,
  moneyCheckup,
  type Checkup,
  type CheckupFacts,
  type MonthKey,
  type MonthReviewFacts,
} from '@money-plant/core';
import { accounts, postings, transactions } from '@money-plant/db-schema';
import { currentMonth, incomeThisMonth, monthOverview, spendingInMonth } from './budgets';
import { getDb } from './db';
import { openDisputeEntryIds } from './disputes';
import { notifyLedgerChange } from './events';
import { homeCurrency } from './home-currency';
import { kvGet, kvSet } from './kv';
import { homeConverter } from './home-money';
import { listAccountBalances } from './ledger';
import { supabase } from './supabase';

/**
 * NW-8 (decision 0064): the money check-up, gathered from the ledger. The
 * checks themselves are in packages/core (checkup.ts). The insurance answers
 * and each month's score ride in the user's metadata under `checkup`, like
 * HOME-6's settings, so every device has them.
 */

// ---------------------------------------------------------------------------
// Settings in the user's metadata

export interface CheckupSettings {
  health: boolean | null;
  term: boolean | null;
  /** The score as it stood at each month's review, by "YYYY-MM-01"; the last 12 kept. */
  scores: Record<string, number>;
}

const KEY = 'checkup';
const DEFAULTS: CheckupSettings = { health: null, term: null, scores: {} };
let current: CheckupSettings = DEFAULTS;
const listeners = new Set<() => void>();

export function checkupSettings(): CheckupSettings {
  return current;
}

const answer = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

export function applyCheckupSettings(metadata: unknown): void {
  const raw = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[KEY] : undefined;
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const scores: Record<string, number> = {};
  if (v.scores && typeof v.scores === 'object') {
    for (const [month, score] of Object.entries(v.scores as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}-01$/.test(month) && typeof score === 'number' && Number.isInteger(score) && score >= 0 && score <= 100) scores[month] = score;
    }
  }
  const next: CheckupSettings = { health: answer(v.health), term: answer(v.term), scores };
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  for (const listener of listeners) listener();
  notifyLedgerChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCheckupSettings(): CheckupSettings {
  return useSyncExternalStore(subscribe, checkupSettings, checkupSettings);
}

/** Needs the network: the metadata lives on the server. */
export async function setCheckupSettings(change: Partial<CheckupSettings>): Promise<void> {
  const next = { ...current, ...change };
  const { error } = await supabase.auth.updateUser({ data: { [KEY]: next } });
  if (error) throw error;
  applyCheckupSettings({ [KEY]: next });
}

// ---------------------------------------------------------------------------
// Gathering the facts

/** Money you can reach in days: bank, cash, wallets and deposits (funds and shares left out). */
const LIQUID_TYPES = new Set(['bank', 'cash', 'wallet', 'fd', 'rd']);
/** How many full months the averages look back over. */
const MONTHS = 3;
/** Payees or categories that look like an insurance premium, for the "Looks like yes" hint. */
const INSURANCE_WORDS = /insurance|assurance|\blic\b|policy ?bazaar|acko|niva bupa|star health|care health|ergo|max life|bajaj allianz|tata aia|sbi life|hdfc life|icici pru/i;

/** Average of the months that had any spending; null when none did. */
async function monthlyAverages(month: MonthKey): Promise<{ spend: number | null; income: number | null; months: MonthKey[] }> {
  const disputed = await openDisputeEntryIds().catch(() => new Set<string>());
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(month, -(i + 1)));
  const rows = await Promise.all(months.map(async (m) => ({ month: m, spend: await spendingInMonth(m, disputed), income: await incomeThisMonth(m) })));
  const full = rows.filter((r) => r.spend > 0);
  if (full.length === 0) return { spend: null, income: null, months: [] };
  const spend = Math.round(full.reduce((s, r) => s + r.spend, 0) / full.length);
  const incomeTotal = full.reduce((s, r) => s + r.income, 0);
  return { spend, income: incomeTotal > 0 ? Math.round(incomeTotal / full.length) : null, months: full.map((r) => r.month) };
}

/** Money paid into loans over the months, in the home currency, a month on average. */
async function monthlyLoanPayments(loanIds: readonly string[], months: readonly MonthKey[]): Promise<number | null> {
  if (months.length === 0) return null;
  if (loanIds.length === 0) return 0;
  const db = await getDb();
  const sorted = [...months].sort();
  const start = monthBounds(sorted[0]!).start;
  const end = monthBounds(sorted[sorted.length - 1]!).end;
  const rows = db
    .select({ amount: postings.amountPaise, currency: postings.currency, occurredAt: transactions.occurredAt })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, [...loanIds]), gt(postings.amountPaise, 0), isNull(transactions.deletedAt), gte(transactions.occurredAt, start), lt(transactions.occurredAt, end), notInArray(transactions.kind, ['adjustment'])))
    .all();
  const converter = await homeConverter(rows);
  const total = rows.reduce((s, r) => s + (converter.toHome(r.amount, r.currency, r.occurredAt) ?? 0), 0);
  return Math.round(total / months.length);
}

/** Whether something like an insurance premium was paid in the last year. */
async function paidInsurance(): Promise<boolean> {
  const db = await getDb();
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const rows = db
    .select({ payee: transactions.counterparty, category: accounts.name })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .innerJoin(accounts, eq(accounts.id, postings.accountId))
    .where(and(isNull(transactions.deletedAt), gte(transactions.occurredAt, since), eq(accounts.type, 'category'), gt(postings.amountPaise, 0)))
    .all();
  return rows.some((r) => INSURANCE_WORDS.test(r.payee ?? '') || INSURANCE_WORDS.test(r.category));
}

export interface CheckupView {
  checkup: Checkup;
  facts: CheckupFacts;
  /** Months the averages came from. */
  months: MonthKey[];
  /** An insurance premium seems to have been paid in the last year. */
  insuranceSeen: boolean;
}

/**
 * The check-up as it stands, with averages over the full months before
 * `month` (default this month, so the last three full months).
 */
export async function loadCheckup(month: MonthKey = currentMonth(), settings: CheckupSettings = checkupSettings()): Promise<CheckupView> {
  const [balances, averages, overview, insuranceSeen] = await Promise.all([
    listAccountBalances(),
    monthlyAverages(month),
    monthOverview(addMonths(month, -1)),
    paidInsurance().catch(() => false),
  ]);

  const liquidAccounts = balances.filter((b) => LIQUID_TYPES.has(b.account.type) && !b.liability && b.inNetWorth && b.homeValue !== null);
  const liquid = liquidAccounts.length > 0 ? liquidAccounts.reduce((s, b) => s + b.homeValue!, 0) : null;

  // Card use: cards with a limit. A card in another currency is converted at the rate its balance was.
  let owed = 0;
  let limit = 0;
  for (const b of balances) {
    const cardLimit = b.account.creditLimitPaise;
    if (b.account.type !== 'credit_card' || cardLimit === null || cardLimit <= 0 || b.homeValue === null) continue;
    const rate = b.account.currency === homeCurrency() ? 1 : b.value !== 0 ? Math.abs(b.homeValue / b.value) : null;
    if (rate === null) continue;
    owed += Math.max(0, -b.homeValue);
    limit += Math.round(cardLimit * rate);
  }

  const loanIds = balances.filter((b) => b.account.type === 'loan').map((b) => b.account.id);
  const monthlyDebt = await monthlyLoanPayments(loanIds, averages.months);

  const budgeted = overview.lines.filter((l) => l.category && l.limit !== null && !l.inParentBudget);
  const facts: CheckupFacts = {
    liquid,
    monthlySpend: averages.spend,
    monthlyIncome: averages.income,
    cards: limit > 0 ? { owed, limit } : null,
    monthlyDebt,
    insurance: { health: settings.health, term: settings.term },
    budgets: budgeted.length > 0 ? { kept: budgeted.filter((l) => l.spent <= l.limit!).length, total: budgeted.length } : null,
  };
  return { checkup: moneyCheckup(facts), facts, months: averages.months, insuranceSeen };
}

// ---------------------------------------------------------------------------
// The month review

export interface ReviewScore {
  score: number;
  /** Against the score kept at the month before's review, or null when there was none. */
  change: number | null;
  fixFirst: Checkup['fixFirst'];
}

/**
 * The score for a month's review, for the full months up to and including
 * `month`, kept in the metadata so next month can show the change. Quietly
 * skips keeping it when offline.
 */
export async function reviewScore(month: MonthKey): Promise<ReviewScore | null> {
  const settings = checkupSettings();
  const { checkup } = await loadCheckup(addMonths(month, 1));
  // The first score worked out for a month stands, so the change stays the same each time the review opens.
  const score = settings.scores[month] ?? checkup.score;
  if (score === null) return null;
  const before = settings.scores[addMonths(month, -1)];
  if (settings.scores[month] === undefined) {
    const scores = Object.fromEntries(
      Object.entries({ ...settings.scores, [month]: score })
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .slice(-12),
    );
    await setCheckupSettings({ scores }).catch(() => undefined);
  }
  return { score, change: before === undefined ? null : score - before, fixFirst: checkup.fixFirst };
}

/**
 * The six numbers for the AI write-up; percents end in "Percent" so the
 * write-up may quote them. Kept on the phone the first time they are worked
 * out for a month, so balances moving later don't change the facts and queue
 * the write-up again.
 */
export async function checkupFacts(month: MonthKey): Promise<MonthReviewFacts['checkup']> {
  const key = `checkup.facts.${month}`;
  const kept = await kvGet(key);
  if (kept !== null) return JSON.parse(kept) as MonthReviewFacts['checkup'];
  const { checkup } = await loadCheckup(addMonths(month, 1));
  if (checkup.score === null) return undefined;
  const pct = (v: number | null) => (v === null ? null : Math.round(v * 100));
  const value = (k: string) => checkup.checks.find((c) => c.key === k)?.value ?? null;
  const shown = (k: string) => checkup.checks.find((c) => c.key === k)?.shown ?? null;
  const emergency = value('emergency');
  const facts: NonNullable<MonthReviewFacts['checkup']> = {
    score: checkup.score,
    fixFirst: checkup.fixFirst ? { title: checkup.fixFirst.title, aim: checkup.fixFirst.aim, step: checkup.fixFirst.step } : null,
    emergencyMonths: emergency === null ? null : Math.round(emergency * 10) / 10,
    savingsPercent: pct(value('savings')),
    cardUsePercent: pct(value('cards')),
    debtPercent: pct(value('debt')),
    insurance: shown('insurance'),
    budgetsKept: shown('budgets'),
    aims: {
      emergencyMonths: CHECKUP_AIMS.emergency.full,
      savingsPercent: Math.round(CHECKUP_AIMS.savings.full * 100),
      cardUsePercent: Math.round(CHECKUP_AIMS.cards.full * 100),
      debtPercent: Math.round(CHECKUP_AIMS.debt.full * 100),
    },
  };
  await kvSet(key, JSON.stringify(facts));
  return facts;
}
