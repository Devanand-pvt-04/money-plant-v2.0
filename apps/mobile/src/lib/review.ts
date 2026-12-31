import {
  addMonths,
  reviewChangeStartsFrom,
  findOneOffs,
  overspends,
  paise,
  REVIEW_STEP,
  reviewSuggestions,
  spendingHabits,
  stillIgnored,
  suggestionStep,
  type HabitItem,
  type SpendingHabits,
  type BudgetSuggestion,
  type MonthKey,
  type Overspend,
  type Paise,
  type ReviewLine,
  type ReviewSnapshot,
  type SeenEntry,
  type SpendItem,
} from '@money-plant/core';
import { formatMonth } from '@/components/format';
import { homeCurrency } from './home-currency';
import { carryChoices, categoryBreakdown, currentMonth, incomeThisMonth, monthOverview, reviewItems, setBudget, type CarryChoice, type MonthOverview, type ReviewItem } from './budgets';
import type { CategoryNode } from './categories';
import { kvGet, kvRemove, kvSet } from './kv';
import { cancelScheduled, notifyAt } from './notifications';
import { closedAt } from './review-window';

/** Payees and entries shown under each overspend. */
const CAUSES = 3;
/** Biggest categories shown when no budget went over. */
const BIGGEST = 5;

export interface ReviewOverspend extends Overspend {
  category: CategoryNode;
  payees: { merchant: string; amount: Paise; count: number }[];
  largest: SpendItem[];
}

export interface ReviewSuggestion extends BudgetSuggestion {
  category: CategoryNode;
}

export interface MonthReview {
  month: MonthKey;
  /** All spending: in budgeted categories and outside them. */
  spent: Paise;
  /** The month's total budget, or null with no budgets. */
  budget: Paise | null;
  /** Spent in budgeted categories. */
  inBudgets: Paise;
  outside: Paise;
  income: Paise;
  overspends: ReviewOverspend[];
  /** Top-level categories by spending, for months with nothing over. */
  biggest: { category: CategoryNode; spent: Paise; usual: Paise }[];
  uncategorised: { category: CategoryNode; count: number; amount: Paise } | null;
  suggestions: ReviewSuggestion[];
  /** Decision 0044: suggestions ignored in this month's review, kept under Ignored with Bring back. */
  ignored: ReviewSuggestion[];
  /** Decision 0044: how the month's spending behaved, worked out from its entries. */
  habits: SpendingHabits;
  /** BUD-5: leftovers and overspends that can carry into this month; empty for older months. */
  carries: CarryChoice[];
  /** BUD-5: how each budget's limit this month came about, keyed by category: what was set, plus or minus carries. */
  limits: Record<string, BudgetMaking>;
  /** BUD-5: earlier overspends still to come off after this month; `waiting` when the category has no budget to take them from. */
  stillComingOff: { category: CategoryNode; from: MonthKey; left: Paise; clearsBy: MonthKey | null; waiting: boolean }[];
  moved: MonthOverview['moved'];
  /** Decision 0066: what this review shows, to compare with the next visit. */
  seen: Omit<ReviewSnapshot, 'at'>;
  /** Category names by id, for saying what changed. */
  names: Record<string, string>;
}

/** Decision 0066: one line per entry, its spending postings added up and filed under the largest. */
function seenEntries(items: ReviewItem[]): Record<string, SeenEntry> {
  const out: Record<string, SeenEntry & { biggest: number }> = {};
  for (const item of items) {
    const was = out[item.transactionId];
    if (!was) {
      out[item.transactionId] = { amount: item.amount, categoryId: item.categoryId, place: item.place, occurredAt: item.occurredAt, biggest: Math.abs(item.amount) };
      continue;
    }
    was.amount += item.amount;
    if (Math.abs(item.amount) > was.biggest) {
      was.biggest = Math.abs(item.amount);
      was.categoryId = item.categoryId;
    }
  }
  return Object.fromEntries(Object.entries(out).map(([id, { biggest: _, ...entry }]) => [id, entry]));
}

/** BUD-5: a month's budget for one category, before and after carries. */
export interface BudgetMaking {
  /** Set for the month (its own budget, else the every-month one), before carries. */
  set: Paise;
  carriedIn: Paise | null;
  takenOff: Paise | null;
  /** The months whose overspends came off this one, oldest first. */
  takenFor: MonthKey[];
}

const ignoredKey = (categoryId: string) => `review.ignored.${categoryId}`;

/** What was ignored: the amount, and (from decision 0044) the review it was ignored in. Older values are a bare amount. */
async function readIgnored(categoryId: string): Promise<{ amount: number; month: MonthKey | null } | null> {
  const raw = await kvGet(ignoredKey(categoryId));
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value === 'number') return { amount: value, month: null };
    const v = value as { amount?: unknown; month?: unknown };
    return typeof v.amount === 'number' ? { amount: v.amount, month: typeof v.month === 'string' ? v.month : null } : null;
  } catch {
    return null;
  }
}

/** The local dates of a month counted for habits: all of it, or up to today while it's still going. */
function countedDays(month: MonthKey, now = new Date()): string[] {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(year, m, 0).getDate();
  const today = month === currentMonth() ? now.getDate() : last;
  return Array.from({ length: today }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

function habitItem(item: ReviewItem): HabitItem {
  const d = new Date(item.occurredAt);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { amount: item.amount, place: item.place, date, hour: d.getHours() };
}

/**
 * BUD-4: the month review, worked out on the phone from the ledger. Every
 * figure comes from the same queries as the Budgets tab, so each one opens
 * the entries behind it.
 */
export async function monthReview(month: MonthKey): Promise<MonthReview> {
  const [overview, income, items, ...before] = await Promise.all([
    monthOverview(month),
    incomeThisMonth(month),
    Promise.all([-2, -1, 0].map((n) => reviewItems(addMonths(month, n)))),
    ...[3, 2, 1].map((n) => monthOverview(addMonths(month, -n))),
  ]);
  const spentBefore = (id: string) => before.map((o) => o.lines.find((l) => l.category?.id === id)?.spent ?? paise(0));
  const branchHasBudget = (id: string) => overview.lines.some((l) => l.limit !== null && (l.category!.id === id || l.category!.parentId === id));

  const byId = new Map(overview.lines.map((l) => [l.category!.id, l.category!]));
  // Budgets are in the home currency, so suggestions round in it (decision 0017).
  const home = homeCurrency();
  const step = home === 'INR' ? REVIEW_STEP : Math.max(1, suggestionStep(home) / 5);
  // Decision 0044: each category's entries over the 3 months, for leaving one-offs out of its suggestion.
  const tagged = items.flatMap((month, monthIndex) => month.map((item) => ({ ...item, monthIndex })));
  const inLine = (id: string) => tagged.filter((i) => i.categoryId === id || byId.get(i.categoryId)?.parentId === id);
  const reviewLines: ReviewLine[] = overview.lines
    .filter((l) => !l.category!.system)
    .map((l) => ({
      categoryId: l.category!.id,
      spent: l.spent,
      limit: l.limit,
      // BUD-5: suggestions change the every-month budget, so they compare against it, not against carries.
      everyMonth: l.limit === null ? null : (l.setting.default ?? l.setting.limit),
      previous: spentBefore(l.category!.id),
      canStart: l.category!.parentId === null && !branchHasBudget(l.category!.id),
      oneOffs: findOneOffs(inLine(l.category!.id), home === 'INR' ? undefined : 3 * suggestionStep(home)),
    }));

  const over = await Promise.all(
    overspends(reviewLines).map(async (o) => {
      const detail = await categoryBreakdown(month, o.categoryId);
      return { ...o, category: byId.get(o.categoryId)!, payees: detail.byMerchant.slice(0, CAUSES), largest: detail.largest.slice(0, CAUSES) };
    }),
  );

  const suggestions: ReviewSuggestion[] = [];
  const ignored: ReviewSuggestion[] = [];
  for (const s of reviewSuggestions(reviewLines, home === 'INR' ? {} : { step, startMin: 2 * suggestionStep(home) })) {
    const was = await readIgnored(s.categoryId);
    const state = was ? stillIgnored(was, s, month) : 'ask';
    if (state === 'hidden') continue;
    (state === 'here' ? ignored : suggestions).push({ ...s, category: byId.get(s.categoryId)! });
  }
  const habits = spendingHabits(items[2]!.map(habitItem), countedDays(month), home === 'INR' ? {} : { smallUnder: 3 * suggestionStep(home) / 5 });

  const uncategorisedLine = overview.lines.find((l) => l.category!.system && l.spent > 0);
  let uncategorised: MonthReview['uncategorised'] = null;
  if (uncategorisedLine) {
    const detail = await categoryBreakdown(month, uncategorisedLine.category!.id);
    const count = detail.byMerchant.reduce((sum, m) => sum + m.count, 0);
    uncategorised = { category: uncategorisedLine.category!, count, amount: uncategorisedLine.spent };
  }

  const budget = overview.overall.limit;
  const carries = await carryChoices(month, { from: overview });
  return {
    month,
    spent: paise(overview.overall.spent + overview.outside),
    budget,
    inBudgets: overview.overall.spent,
    outside: overview.outside,
    income,
    overspends: over,
    biggest: overview.lines
      .filter((l) => l.category!.parentId === null && l.spent > 0)
      .sort((a, b) => b.spent - a.spent)
      .slice(0, BIGGEST)
      .map((l) => {
        const before = spentBefore(l.category!.id);
        return { category: l.category!, spent: l.spent, usual: paise(Math.round(before.reduce((sum, v) => sum + v, 0) / before.length)) };
      }),
    uncategorised,
    suggestions,
    ignored,
    habits,
    carries,
    limits: Object.fromEntries(
      overview.lines
        .filter((l) => l.limit !== null && l.setting.limit !== null)
        .map((l) => [
          l.category!.id,
          {
            set: l.setting.limit!,
            carriedIn: l.carriedIn,
            takenOff: l.takenOff,
            takenFor: [...new Set(l.overspends.filter((d) => d.taken > 0).map((d) => d.from))].sort(),
          },
        ]),
    ),
    stillComingOff: overview.lines.flatMap((l) =>
      l.overspends
        .filter((d) => d.left > 0 && d.into <= month)
        .map((d) => ({ category: l.category!, from: d.from, left: d.left, clearsBy: d.clearsBy, waiting: l.limit === null })),
    ),
    moved: overview.moved,
    seen: {
      spent: overview.overall.spent + overview.outside,
      income,
      categories: Object.fromEntries(overview.lines.filter((l) => l.spent !== 0).map((l) => [l.category!.id, l.spent])),
      carries: Object.fromEntries(carries.map((c) => [c.category.id, c.answer])),
      entries: seenEntries(items[2]!),
    },
    names: Object.fromEntries(overview.lines.map((l) => [l.category!.id, l.category!.name])),
  };
}

/** Decision 0058: the first month a budget accepted in `month`'s review applies to. */
export function suggestionStartsFrom(month: MonthKey): MonthKey {
  return reviewChangeStartsFrom(month, currentMonth());
}

/** Accepting a suggestion in `month`'s review sets that category's budget for every month from the month after (BUD-1, decision 0058). */
export async function acceptSuggestion(categoryId: string, limit: Paise, month: MonthKey): Promise<void> {
  await setBudget(null, categoryId, limit, suggestionStartsFrom(month));
}

/**
 * Decision 0044: an ignored suggestion stays in this month's review under
 * Ignored. A later review offers it again once the amount moves by more than 10%.
 */
export async function ignoreSuggestion(suggestion: BudgetSuggestion, month: MonthKey): Promise<void> {
  await kvSet(ignoredKey(suggestion.categoryId), JSON.stringify({ amount: suggestion.suggested, month }));
}

/** Bring back: the suggestion returns to the list with Accept, Edit and Ignore. */
export async function unignoreSuggestion(categoryId: string): Promise<void> {
  await kvRemove(ignoredKey(categoryId));
}

/** The month whose review is the latest one ready: last month. */
export function lastMonth(): MonthKey {
  return addMonths(currentMonth(), -1);
}

export const REVIEW_HOUR = 9;

/** Decision 0066: the nudge on a month's last evening, unless it has been closed. */
export const REVIEW_NUDGE_HOUR = 20;

/**
 * BUD-4 (decision 0066): the review opens all of the month's last day. A
 * nudge at 8 pm that evening and a reminder at 9 am on the 1st, both left
 * out once the user has closed the month. Scheduled again on every refresh
 * and after closing or reopening, under fixed ids, so they always point at
 * the month that is ending.
 */
export async function scheduleMonthReview(): Promise<void> {
  const month = currentMonth();
  const [year, index] = [Number(month.slice(0, 4)), Number(month.slice(5)) - 1];
  const name = formatMonth(month).split(' ')[0]!;
  const url = `/month-review?month=${month}`;
  if (await closedAt(month)) {
    await cancelScheduled('month-review');
    return;
  }
  await notifyAt({
    id: 'month-review-evening',
    channel: 'budgets',
    at: new Date(year, index + 1, 0, REVIEW_NUDGE_HOUR, 0, 0),
    title: `Done with ${name}?`,
    body: `Your ${name} review is open. Close the month whenever you're ready, or it closes by itself at midnight.`,
    data: { url },
  });
  await notifyAt({
    id: 'month-review',
    channel: 'budgets',
    at: new Date(year, index + 1, 1, REVIEW_HOUR, 0, 0),
    title: `Your ${name} review is ready`,
    body: 'See what went over and why, carry leftovers into the new month, and budget changes.',
    data: { url },
  });
}
