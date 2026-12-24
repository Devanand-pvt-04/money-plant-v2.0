import { normaliseMerchant } from '@money-plant/categoriser';
import { payeeMatches } from '@money-plant/matcher';
import { DEFAULT_CURRENCY, addDays, dateKey, findLeaks, paise, type Leak, type LeakEntry, type LeakRecurring } from '@money-plant/core';
import { formatAmount } from '@/components/format';
import { flatten, listCategories } from './categories';
import { homeCurrency } from './home-currency';
import { homeConverter, localDay } from './home-money';
import { dismissedLeaks } from './leak-dismissed';
import { listTransactions, type TransactionRow } from './ledger';
import { listRecurring } from './recurring';

/**
 * HOME-5 (decision 0059): "Worth a look". The phone reads its own entries and
 * recurring payments and finds price rises, double charges, bank charges,
 * subscriptions still being paid, first foreign charges and big first
 * payments (packages/core/leaks.ts). Nothing is sent anywhere to find them.
 */

/** How far back the checks look: two quarters and a margin. */
const HISTORY_DAYS = 200;
/** Subscriptions a person may forget about: streaming and apps, a gym, DTH. */
const SUBSCRIPTION_KEYS = new Set(['entertainment.subscriptions', 'health.fitness', 'bills.dth']);

export interface LeakData {
  leaks: Leak[];
  /** The entries each finding points at, by id. */
  rows: Map<string, TransactionRow>;
}

export async function loadLeaks(): Promise<LeakData> {
  const today = dateKey(new Date());
  const from = new Date(`${addDays(today, -HISTORY_DAYS)}T00:00:00`).toISOString();
  const to = new Date(`${addDays(today, 1)}T00:00:00`).toISOString();
  const [rows, recurring, tree] = await Promise.all([listTransactions({ from, to }), listRecurring(), listCategories()]);
  const keyOf = new Map(flatten(tree).map((c) => [c.id, c.key]));
  const converter = await homeConverter(rows.flatMap((r) => r.legs.map((l) => ({ currency: l.currency, occurredAt: r.tx.occurredAt }))));

  const entries: (LeakEntry & { vpa: string | null; merchant: string | null })[] = [];
  for (const row of rows) {
    if (row.settled || row.fromBefore) continue;
    const leg = row.legs.length === 1 ? row.legs[0]! : row.legs.find((l) => l.amount < 0);
    if (!leg) continue;
    const amount = converter.toHome(Math.abs(leg.amount), leg.currency, row.tx.occurredAt);
    if (amount === null || amount === 0) continue;
    const fields = row.tx.sources.map((s) => s.parsedFields);
    const vpa = (fields.find((f) => typeof f.vpa === 'string')?.vpa as string | undefined) ?? null;
    const charged = (fields.find((f) => f.foreign && typeof f.foreign === 'object')?.foreign as { currency?: string } | undefined)?.currency;
    const merchant = row.tx.counterparty ? normaliseMerchant(row.tx.counterparty) : null;
    entries.push({
      id: row.tx.id,
      date: localDay(row.tx.occurredAt),
      at: row.tx.occurredAt,
      amount: paise(amount),
      direction: leg.amount < 0 ? 'debit' : 'credit',
      transfer: row.tx.kind !== 'expense',
      accountId: leg.accountId,
      accountCurrency: leg.currency,
      currency: charged ?? leg.currency,
      payee: vpa ?? (merchant || null),
      payeeName: row.tx.counterparty ?? vpa,
      fee: fields.some((f) => f.fee === true),
      categoryKey: row.category ? (keyOf.get(row.category.id) ?? null) : null,
      vpa,
      merchant: merchant || null,
    });
  }

  const debits = entries.filter((e) => e.direction === 'debit').sort((a, b) => b.at.localeCompare(a.at));
  const recurringIn: LeakRecurring[] = [];
  for (const r of recurring) {
    if (r.status !== 'active') continue;
    const payments = debits.filter((e) => payeeMatches(r, e)).map((e) => ({ id: e.id, date: e.date, amount: e.amount }));
    const amount = converter.toHome(r.amount, r.currency ?? DEFAULT_CURRENCY, new Date().toISOString());
    const latest = payments[0] ? entries.find((e) => e.id === payments[0]!.id) : undefined;
    // A subscription by its own category, or by the category of the entry that paid it last
    // (which an accepted "What is this?" answer from AI may have set, AI-3).
    const key = (r.categoryId ? keyOf.get(r.categoryId) : null) ?? latest?.categoryKey ?? null;
    recurringIn.push({
      id: r.id,
      name: r.name,
      amount: paise(amount ?? r.amount),
      cadence: r.cadence,
      subscription: key !== null && SUBSCRIPTION_KEYS.has(key),
      payments,
    });
  }

  const leaks = findLeaks({ today, entries, recurring: recurringIn, dismissed: dismissedLeaks() });
  const byId = new Map(rows.map((r) => [r.tx.id, r]));
  return { leaks, rows: byId };
}

const money = (amount: number) => formatAmount(amount, homeCurrency());

const QUARTER_NAMES = ['Jan to Mar', 'Apr to Jun', 'Jul to Sep', 'Oct to Dec'];
const CADENCE_WORD: Record<string, string> = { weekly: 'a week', monthly: 'a month', quarterly: 'a quarter', yearly: 'a year' };

/** The note's words. The phone writes every amount and date; nothing here comes from a model. */
export function leakText(leak: Leak): { title: string; body: string } {
  switch (leak.kind) {
    case 'price_up':
      return { title: `${leak.name} went up`, body: `${money(leak.now)} this time, up from ${money(leak.before)}. Worth checking it's the plan you meant.` };
    case 'twice':
      return { title: `Charged twice at ${leak.payee}`, body: `${money(leak.amount)} twice within a few minutes. If you only paid once, ask for one back.` };
    case 'fees': {
      const q = Number(leak.quarter.slice(-1)) - 1;
      return {
        title: `${money(leak.total)} in bank charges`,
        body: `${leak.count} ${leak.count === 1 ? 'charge' : 'charges'} from ${QUARTER_NAMES[q]}: alerts, balance or card fees. Some can be turned off or waived.`,
      };
    }
    case 'still_paying':
      return { title: `Still using ${leak.name}?`, body: `${money(leak.amount)} ${CADENCE_WORD[leak.cadence] ?? ''}, ${money(leak.yearly)} a year.` };
    case 'new_currency':
      return {
        title: `First charge in ${leak.currency}`,
        body: `${leak.payee ? `${leak.payee}, ` : ''}${money(leak.amount)}. Card charges abroad often add a markup fee; check it was you.`,
      };
    case 'big_first':
      return { title: `Big first payment to ${leak.payee}`, body: `${money(leak.amount)}, more than almost anything you usually pay. Check it was you.` };
  }
}
