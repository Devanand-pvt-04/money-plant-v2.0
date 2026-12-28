import { and, eq, gt, gte, inArray, isNull, notInArray } from 'drizzle-orm';
import {
  DEFAULT_CURRENCY,
  INCOME_LOOKBACK_DAYS,
  addDays,
  addMonths,
  addMonthsToDate,
  affordVerdict,
  buildForecast,
  dateKey,
  daysBetween,
  detectIncome,
  monthElapsed,
  monthOf,
  incomeDue,
  nextIncomeDay,
  nextMonthStart,
  nextStatementDate,
  occurrencesBetween,
  paise,
  purchaseItems,
  type AffordVerdict,
  type CurrencyCode,
  type DateKey,
  type Forecast,
  type ForecastItem,
  type IncomeGuess,
  type Paise,
  type Purchase,
} from '@money-plant/core';
import { postings, transactions } from '@money-plant/db-schema';
import { cardBillsDue } from './cards';
import { setAsideTotal } from './goals';
import { getDb } from './db';
import { homeCurrency } from './home-currency';
import { homeConverter } from './home-money';
import { listAccountBalances, type AccountBalance } from './ledger';
import { listRecurring } from './recurring';
import { currentMonth, monthOverview, spendingCategoryIds, spendingInMonth } from './budgets';
import { safeSettings, type SafeSettings } from './safe-settings';

/**
 * HOME-6 (decision 0059): what is safe to spend until the next income day,
 * and "Can I afford it?". The forecast is plain sums over the ledger
 * (packages/core/forecast.ts); AI only helps read a question typed in words.
 */

// ---------------------------------------------------------------------------
// Gathering what the forecast needs

const SPENDING_TYPES = new Set(['bank', 'cash', 'wallet']);

/** Whether an account counts as spending money by default. */
export const isDefaultSpending = (b: AccountBalance): boolean => SPENDING_TYPES.has(b.account.type) && !b.liability;

export interface SafeToSpend {
  forecast: Forecast;
  today: DateKey;
  until: DateKey;
  /** Where the income day came from. */
  income: { from: 'set' | 'detected' | 'month-end'; guess: IncomeGuess | null; amount: Paise | null; late: boolean };
  /** The spending accounts counted, and their money now. */
  accounts: AccountBalance[];
  /** Accounts left out because no rate is known yet for their currency. */
  unconverted: AccountBalance[];
  /** Usual everyday spending a day, bills left out. */
  dailySpend: Paise;
  /** Whether this month's budgets set the spending (else the usual daily spend). */
  fromBudgets: boolean;
  /** Everything the forecast needs to redraw with a purchase. */
  input: Parameters<typeof buildForecast>[0];
  currency: CurrencyCode;
  /** True when an account in another currency was converted at today's rate. */
  estimate: boolean;
  /** BUD-7: money set aside for goals, taken off the money now. */
  setAside: Paise;
}

/** Credits into the spending accounts over the last months, for spotting a salary. */
async function recentCredits(accountIds: readonly string[], today: DateKey) {
  if (accountIds.length === 0) return [];
  const db = await getDb();
  const since = new Date(`${addDays(today, -INCOME_LOOKBACK_DAYS)}T00:00:00`).toISOString();
  return db
    .select({ amount: postings.amountPaise, currency: postings.currency, occurredAt: transactions.occurredAt, payer: transactions.counterparty })
    .from(postings)
    .innerJoin(transactions, eq(transactions.id, postings.transactionId))
    .where(and(inArray(postings.accountId, [...accountIds]), gt(postings.amountPaise, 0), isNull(transactions.deletedAt), gte(transactions.occurredAt, since), notInArray(transactions.kind, ['transfer', 'adjustment', 'iou'])))
    .all()
    .filter((r) => (r.currency ?? DEFAULT_CURRENCY) === homeCurrency())
    .map((r) => ({ date: dateKey(new Date(r.occurredAt)), amount: paise(r.amount), payer: r.payer ?? '' }));
}

/** Usual everyday spending a day: the last three full months' spending, recurring bills taken out. */
async function usualDailySpend(recurringMonthly: number, today: DateKey): Promise<Paise> {
  const month = monthOf(new Date(`${today}T12:00:00`));
  const past = await Promise.all([1, 2, 3].map((n) => spendingInMonth(addMonths(month, -n))));
  const full = past.filter((m) => m > 0);
  if (full.length > 0) {
    const monthly = full.reduce((s, m) => s + m, 0) / full.length;
    return paise(Math.max(0, Math.round((monthly - recurringMonthly) / 30)));
  }
  // A new user: this month so far.
  const elapsedDays = Math.max(1, Math.round(monthElapsed(month, new Date()) * 30));
  return paise(Math.max(0, Math.round((await spendingInMonth(month)) / elapsedDays)));
}

const MONTHLY_FACTOR: Record<string, number> = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };

export async function loadSafeToSpend(settings: SafeSettings = safeSettings()): Promise<SafeToSpend> {
  const today = dateKey(new Date());
  const currency = homeCurrency();
  const [balances, recurring, overview, cards, spendingIds0] = await Promise.all([
    listAccountBalances(),
    listRecurring(),
    monthOverview(currentMonth()),
    cardBillsDue(today).catch(() => []),
    spendingCategoryIds(),
  ]);

  const chosen = settings.accounts ? new Set(settings.accounts) : null;
  const spending = balances.filter((b) => (chosen ? chosen.has(b.account.id) : isDefaultSpending(b)) && !b.liability);
  const counted = spending.filter((b) => b.homeValue !== null);
  const unconverted = spending.filter((b) => b.homeValue === null);
  // BUD-7: money set aside for goals stays in these accounts but is spoken for.
  const setAside = await setAsideTotal().catch(() => paise(0));
  const start = paise(Math.max(0, counted.reduce((s, b) => s + (b.homeValue ?? 0), 0) - setAside));
  const estimate = counted.some((b) => b.account.currency !== currency);

  // The next income day: the user's own, else a detected salary, else month end.
  const credits = await recentCredits(spending.map((b) => b.account.id), today);
  const guess = detectIncome(credits, today);
  const monthEnd = nextMonthStart(today);
  const day = settings.irregular ? null : (settings.day ?? guess?.day ?? null);
  const incomeAmount = settings.irregular ? null : settings.amount !== null ? paise(settings.amount) : settings.day === null || settings.day === guess?.day ? (guess?.amount ?? null) : null;
  // Decision 0063: a salary a few days late is still to come; one paid early is already in.
  const due = day === null ? { date: monthEnd, late: false } : incomeDue(today, day, incomeAmount, credits);
  const until = due.date;
  const from: SafeToSpend['income']['from'] = settings.irregular || day === null ? 'month-end' : settings.day !== null ? 'set' : 'detected';

  // Bills: recurring payments paid from spending money (a card's land on its bill), and card bills.
  const liabilities = new Set(balances.filter((b) => b.liability).map((b) => b.account.id));
  const own = new Set(balances.map((b) => b.account.id));
  const spendingIds = new Set(spending.map((b) => b.account.id));
  const budgeted = new Set(overview.lines.filter((l) => l.category && (l.limit !== null || l.inParentBudget)).map((l) => l.category!.id));
  const converter = await homeConverter(recurring.map((r) => ({ currency: r.currency ?? DEFAULT_CURRENCY, occurredAt: new Date().toISOString() })));
  const spendingCategories = spendingIds0;
  const items: ForecastItem[] = [];
  let inBudget = 0;
  let recurringMonthly = 0;
  const horizon = addMonthsToDate(until, 3);
  for (const r of recurring) {
    if (r.status !== 'active') continue;
    if (r.accountId && (liabilities.has(r.accountId) || (own.has(r.accountId) && !spendingIds.has(r.accountId)))) continue;
    const amount = converter.toHome(r.amount, r.currency ?? DEFAULT_CURRENCY, new Date().toISOString());
    if (amount === null) continue;
    // Only spending bills come out of usual spending: a SIP was never in it (decision 0063).
    if (r.categoryId && spendingCategories.has(r.categoryId)) recurringMonthly += amount * (MONTHLY_FACTOR[r.cadence] ?? 1);
    for (const date of occurrencesBetween(r, today, horizon)) {
      items.push({ date, amount: paise(amount), title: r.name, kind: 'bill' });
      if (date < monthEnd && r.categoryId && budgeted.has(r.categoryId)) inBudget += amount;
    }
  }
  for (const { account, status } of cards) {
    if (status.remaining <= 0) continue;
    const amount = account.currency === currency ? status.remaining : null;
    if (amount === null) continue;
    items.push({ date: addDays(today, Math.max(0, status.daysLeft ?? 0)), amount, title: `${account.name} bill`, kind: 'card' });
  }

  const dailySpend = await usualDailySpend(recurringMonthly, today);
  const limit = overview.overall.limit;
  const fromBudgets = limit !== null;
  const budgetLeft = fromBudgets ? paise(Math.max(0, limit - overview.overall.spent - inBudget)) : null;
  const input = { today, until, start, items: items.filter((i) => i.date < until), budgetLeft, monthEnd, dailySpend };
  return {
    forecast: buildForecast(input),
    today,
    until,
    income: { from, guess, amount: incomeAmount, late: due.late },
    accounts: counted,
    unconverted,
    dailySpend,
    fromBudgets,
    input: { ...input, items },
    currency,
    estimate,
    setAside,
  };
}

// ---------------------------------------------------------------------------
// Can I afford it?

export interface AffordResult {
  verdict: AffordVerdict;
  after: Forecast;
  /** The forecast ran to here: the income day, or past it to cover the purchase. */
  until: DateKey;
  /** Parts that fall after `until`, not checked. */
  later: { count: number; amount: Paise };
  /** The purchase falls after the income day and the usual income isn't known, so only up to it was checked. */
  incomeUnknown: boolean;
}

/** The day a card purchase is paid: the bill after its next statement, or 30 days on when the cycle isn't known. */
export function cardPaidOn(date: DateKey, card: AccountBalance | null): DateKey {
  const statementDay = card?.account.statementDay ?? null;
  if (statementDay === null) return addDays(date, 30);
  return addDays(nextStatementDate(date, statementDay), card?.account.dueDays ?? 20);
}

export function checkAfford(safe: SafeToSpend, purchase: Purchase): AffordResult {
  const bought = purchaseItems(purchase);
  const first = bought[0]!.date;
  let until = safe.until;
  const income: ForecastItem[] = [];
  const incomeAmount = safe.income.amount;
  const incomeDay = safe.income.from === 'month-end' ? null : Number(safe.until.slice(8, 10));
  let incomeUnknown = false;
  if (first >= until) {
    if (incomeAmount !== null && incomeDay !== null) {
      // Run on past the income day, adding the usual income on each one, until the income day after the purchase.
      let day = until;
      while (day <= first) {
        income.push({ date: day, amount: incomeAmount, title: 'Usual income', kind: 'income' });
        day = nextIncomeDay(day, incomeDay);
      }
      until = day;
    } else {
      incomeUnknown = true;
    }
  }
  // With the income after the income day unknown, the money there is now must cover the first payment:
  // it is checked on the last day before the income day, and the rest counts as later.
  const counted = incomeUnknown ? [{ ...bought[0]!, date: addDays(until, -1) }, ...bought.slice(1)] : bought;
  const inWindow = counted.filter((b) => b.date < until);
  const later = counted.filter((b) => b.date >= until);
  const after = buildForecast({
    ...safe.input,
    until,
    items: [...safe.input.items.filter((i) => i.date < until), ...income, ...inWindow],
  });
  return {
    verdict: affordVerdict(after, safe.dailySpend),
    after,
    until,
    later: { count: later.length, amount: paise(later.reduce((s, b) => s + b.amount, 0)) },
    incomeUnknown,
  };
}

/** Days left until the income day, for "about ₹X a day". */
export const daysUntil = (safe: SafeToSpend): number => Math.max(1, daysBetween(safe.today, safe.until));
