import * as Crypto from 'expo-crypto';
import { wholeUnits, type CurrencyCode, type MonthKey, type MonthReviewFacts, type MonthReviewWriteUp, type Paise } from '@money-plant/core';
import { formatMonth } from '@/components/format';
import { aiEnabled } from './ai-settings';
import { checkupFacts } from './checkup';
import { goalFacts } from './goals';
import { currentMonth } from './budgets';
import { homeCurrency } from './home-currency';
import { kvGet, kvSet } from './kv';
import { lastMonth, monthReview, type MonthReview } from './review';
import { closedAt } from './review-window';
import { supabase } from './supabase';

/**
 * BUD-4 (decisions 0012, 0044 and 0047): the AI write-up above the month
 * review. The phone sends the facts it already shows as a month_review job;
 * the hosted AI runner writes a summary, habits and a cause per overspend and
 * checks every figure against those facts. The write-up is shown only while
 * the facts it was written from still match the numbers on screen.
 */
export type AiReview =
  | { status: 'off' }
  | { status: 'waiting' }
  | { status: 'failed' }
  | { status: 'done'; writeUp: MonthReviewWriteUp };

interface Stored {
  /** The facts the job was queued with, as sent. */
  facts: string;
  jobId: string;
  writeUp?: MonthReviewWriteUp;
  failed?: boolean;
}

const storeKey = (month: MonthKey) => `ai.review.${month}`;
const CHECKED_KEY = 'ai.review.checked';
/** How often a catch-up looks at last month's write-up. */
const CHECK_EVERY_MS = 60 * 60_000;
/** Top-level categories that moved most against their usual, either way. */
const VS_USUAL = 4;

/** Long digit runs (account or phone numbers in a payee label) never leave the phone. */
const payee = (name: string | null) => (name ?? 'Unknown').replace(/\d{4,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Unknown';

function localDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The facts for the AI: the same figures the review screen shows, in whole
 * units of the home currency, which budgets and the review are kept in
 * (decision 0017). Display figures only; nothing is written back.
 */
export function reviewFacts(
  review: MonthReview,
  currency: CurrencyCode,
  goals: MonthReviewFacts['goals'] = undefined,
  checkup: MonthReviewFacts['checkup'] = undefined,
): MonthReviewFacts {
  const whole = (amount: Paise) => wholeUnits(amount, currency);
  const h = review.habits;
  return {
    month: formatMonth(review.month),
    currency,
    spent: whole(review.spent),
    budget: review.budget === null ? null : whole(review.budget),
    inBudgets: whole(review.inBudgets),
    outside: whole(review.outside),
    income: whole(review.income),
    kept: whole((review.income - review.spent) as Paise),
    budgetLeft: review.budget === null ? null : whole((review.budget - review.inBudgets) as Paise),
    overspends: review.overspends.map((o) => ({
      category: o.category.name,
      spent: whole(o.spent),
      limit: whole(o.limit),
      over: whole(o.over),
      usual: o.average > 0 ? whole(o.average) : null,
      payees: o.payees.map((p) => ({ payee: payee(p.merchant), amount: whole(p.amount), count: p.count })),
      largest: o.largest.map((e) => ({ id: e.transactionId, payee: payee(e.counterparty), amount: whole(e.amount), date: localDate(e.occurredAt) })),
    })),
    biggest: review.biggest.map((b) => ({ category: b.category.name, spent: whole(b.spent), usual: b.usual > 0 ? whole(b.usual) : null })),
    uncategorised: review.uncategorised ? { count: review.uncategorised.count, amount: whole(review.uncategorised.amount) } : null,
    suggestions: review.suggestions.map((s) => ({
      category: s.category.name,
      kind: s.kind,
      current: s.current === null ? null : whole(s.current),
      suggested: whole(s.suggested),
    })),
    // Decision 0044: the habit numbers are worked out here, so the AI only writes words around them.
    habits: {
      entries: h.entries,
      averageEntry: whole(h.averageEntry),
      weekdayDaily: whole(h.weekdayDaily),
      weekendDaily: whole(h.weekendDaily),
      weekendTimes: h.weekendTimes,
      small: { under: whole(h.small.under), count: h.small.count, amount: whole(h.small.amount), percent: h.small.percent },
      lateNight: { count: h.lateNight.count, amount: whole(h.lateNight.amount), percent: h.lateNight.percent },
      firstHalf: { amount: whole(h.firstHalf.amount), percent: h.firstHalf.percent },
      noSpendDays: h.noSpendDays,
      daysCounted: h.daysCounted,
      busiestDay: h.busiestDay ? { date: h.busiestDay.date, amount: whole(h.busiestDay.amount) } : null,
      busiestWeekday: h.busiestWeekday ? { day: h.busiestWeekday.day, amount: whole(h.busiestWeekday.amount) } : null,
      topPlaces: h.topPlaces.map((p) => ({ place: payee(p.place), amount: whole(p.amount), count: p.count })),
      keptPercent: review.income > 0 ? Math.round(((review.income - review.spent) / review.income) * 100) : null,
      vsUsual: review.biggest
        .filter((b) => b.usual > 0 && b.spent !== b.usual)
        .map((b) => ({
          category: b.category.name,
          spent: whole(b.spent),
          usual: whole(b.usual),
          change: whole((b.spent - b.usual) as Paise),
          percent: Math.round(((b.spent - b.usual) / b.usual) * 100),
        }))
        .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
        .slice(0, VS_USUAL),
    },
    ...(goals && goals.length > 0 ? { goals } : {}),
    ...(checkup ? { checkup } : {}),
  };
}

async function readStored(month: MonthKey): Promise<Stored | null> {
  try {
    return JSON.parse((await kvGet(storeKey(month))) ?? 'null') as Stored | null;
  } catch {
    return null;
  }
}

const writeStored = (month: MonthKey, stored: Stored) => kvSet(storeKey(month), JSON.stringify(stored));

function asWriteUp(result: unknown): MonthReviewWriteUp | null {
  const r = result as Partial<MonthReviewWriteUp> | null;
  if (!r || typeof r.summary !== 'string' || !Array.isArray(r.causes)) return null;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined);
  return {
    summary: r.summary,
    causes: r.causes.filter((c) => c && typeof c.category === 'string' && typeof c.text === 'string' && Array.isArray(c.transactionIds)),
    habits: Array.isArray(r.habits) ? r.habits.filter((h) => h && typeof h.title === 'string' && typeof h.text === 'string') : undefined,
    wentWell: strings(r.wentWell),
    tryNext: strings(r.tryNext),
  };
}

/** Where a queued job stands, or null when it can't be read (offline) and should be asked again later. */
async function jobState(jobId: string): Promise<{ open: boolean; writeUp: MonthReviewWriteUp | null; missing: boolean } | null> {
  const { data, error } = await supabase.from('ai_jobs').select('status, result').eq('id', jobId).maybeSingle();
  if (error) return null;
  if (!data) return { open: false, writeUp: null, missing: true };
  const open = data.status === 'queued' || data.status === 'running';
  return { open, writeUp: data.status === 'done' ? asWriteUp(data.result) : null, missing: false };
}

async function queue(month: MonthKey, facts: string): Promise<AiReview> {
  const jobId = Crypto.randomUUID();
  // Refused (offline, or the day's limit of reviews): nothing is saved, so the next look asks again.
  const { error } = await supabase.from('ai_jobs').insert({ id: jobId, kind: 'month_review', payload: JSON.parse(facts) });
  if (error) return { status: 'waiting' };
  await writeStored(month, { facts, jobId });
  return { status: 'waiting' };
}

/**
 * The write-up for a finished month: the saved one when the facts are
 * unchanged, else the job's answer, else a new job. One job per month is open
 * at a time; when the numbers change while it runs, the next look queues again.
 */
export async function aiReviewFor(review: MonthReview): Promise<AiReview> {
  const month = review.month;
  const empty = review.spent === 0 && review.income === 0;
  if (empty || !(await aiEnabled())) return { status: 'off' };
  // Decision 0043: this month only once the user has closed it early with "I'm done".
  if (month >= currentMonth() && !(month === currentMonth() && (await closedAt(month)))) return { status: 'off' };
  const facts = JSON.stringify(reviewFacts(review, homeCurrency(), await goalFacts(month, homeCurrency()), await checkupFacts(month).catch(() => undefined)));
  const stored = await readStored(month);
  if (!stored) return queue(month, facts);

  const same = stored.facts === facts;
  if (same && stored.writeUp) return { status: 'done', writeUp: stored.writeUp };
  if (same && stored.failed) return { status: 'failed' };
  if (!stored.writeUp && !stored.failed) {
    const state = await jobState(stored.jobId);
    if (!state || state.open) return { status: 'waiting' };
    if (!state.missing) {
      const finished: Stored = state.writeUp ? { ...stored, writeUp: state.writeUp } : { ...stored, failed: true };
      await writeStored(month, finished);
      if (same) return state.writeUp ? { status: 'done', writeUp: state.writeUp } : { status: 'failed' };
    }
  }
  // The numbers moved since the job was queued (an entry recategorised, a late SMS): write it again.
  return queue(month, facts);
}

/**
 * On sync, at most hourly: queues last month's write-up once the month has
 * ended, so it is usually ready by the 9 am review notification.
 */
export async function refreshAiReview(): Promise<void> {
  if (!(await aiEnabled())) return;
  const last = Number((await kvGet(CHECKED_KEY)) ?? 0);
  if (Date.now() - last < CHECK_EVERY_MS) return;
  await kvSet(CHECKED_KEY, String(Date.now()));
  await aiReviewFor(await monthReview(lastMonth()));
  // Decision 0043: a month closed early gets its write-up before midnight.
  if (await closedAt(currentMonth())) await aiReviewFor(await monthReview(currentMonth()));
}
