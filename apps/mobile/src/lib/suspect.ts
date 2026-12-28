import { normaliseMerchant } from '@money-plant/categoriser';
import { addDays, dateKey, paise, suspectReasons, type CurrencyCode, type SuspectEntry, type SuspectReason } from '@money-plant/core';
import { homeConverter, localDay } from './home-money';
import { kvGet, kvSet } from './kv';
import { listTransactions, type TransactionRow } from './ledger';

/**
 * HOME-7 (decision 0064): "Was this you?" at capture. Plain rules over the
 * phone's own debits (packages/core/rescue.ts); the answers are remembered on
 * this phone, and at most three questions are asked a day.
 */

const HISTORY_DAYS = 90;
const DAILY_LIMIT = 3;
const MEMORY_KEY = 'suspect.memory';
const COUNT_KEY = 'suspect.today';

interface Memory {
  trustedPayees: string[];
  nightYes: number;
}

async function memory(): Promise<Memory> {
  try {
    const saved = JSON.parse((await kvGet(MEMORY_KEY)) ?? '{}') as Partial<Memory>;
    return { trustedPayees: Array.isArray(saved.trustedPayees) ? saved.trustedPayees.filter((p) => typeof p === 'string') : [], nightYes: typeof saved.nightYes === 'number' ? saved.nightYes : 0 };
  } catch {
    return { trustedPayees: [], nightYes: 0 };
  }
}

function payeeOf(row: TransactionRow): string | null {
  const vpa = row.tx.sources.map((s) => s.parsedFields.vpa).find((v): v is string => typeof v === 'string' && v !== '');
  const merchant = row.tx.counterparty ? normaliseMerchant(row.tx.counterparty) : '';
  return vpa ?? (merchant || null);
}

function toSuspect(row: TransactionRow, toHome: (amount: number, currency: CurrencyCode, at: string) => number | null): SuspectEntry | null {
  if (row.tx.kind !== 'expense' || row.settled || row.fromBefore) return null;
  const leg = row.legs.length === 1 ? row.legs[0]! : row.legs.find((l) => l.amount < 0);
  if (!leg || leg.amount >= 0) return null;
  const amount = toHome(Math.abs(leg.amount), leg.currency, row.tx.occurredAt);
  if (amount === null || amount === 0) return null;
  const charged = (row.tx.sources.map((s) => s.parsedFields.foreign).find((f) => f && typeof f === 'object') as { currency?: string } | undefined)?.currency;
  const at = new Date(row.tx.occurredAt);
  return {
    id: row.tx.id,
    at: row.tx.occurredAt,
    date: localDay(row.tx.occurredAt),
    minuteOfDay: at.getHours() * 60 + at.getMinutes(),
    amount: paise(amount),
    accountId: leg.accountId,
    accountCurrency: leg.currency,
    currency: charged ?? leg.currency,
    payee: payeeOf(row),
  };
}

/** Why a just-captured entry is worth a "Was this you?", or [] when it isn't. */
export async function suspectFor(entryId: string): Promise<SuspectReason[]> {
  const today = dateKey(new Date());
  const from = new Date(`${addDays(today, -HISTORY_DAYS - 1)}T00:00:00`).toISOString();
  const to = new Date(`${addDays(today, 1)}T00:00:00`).toISOString();
  const rows = await listTransactions({ from, to });
  const converter = await homeConverter(rows.flatMap((r) => r.legs.map((l) => ({ currency: l.currency, occurredAt: r.tx.occurredAt }))));
  const all = rows.flatMap((r) => toSuspect(r, (amount, currency, at) => converter.toHome(amount, currency, at)) ?? []);
  const entry = all.find((e) => e.id === entryId);
  if (!entry) return [];
  const m = await memory();
  return suspectReasons(entry, all, { trustedPayees: new Set(m.trustedPayees), nightYes: m.nightYes });
}

/** Takes one of the day's three questions; false once they are used. */
export async function takeSuspectSlot(): Promise<boolean> {
  const today = dateKey(new Date());
  let count = 0;
  try {
    const saved = JSON.parse((await kvGet(COUNT_KEY)) ?? 'null') as { day?: string; count?: number } | null;
    if (saved?.day === today && typeof saved.count === 'number') count = saved.count;
  } catch {
    // A broken counter starts again.
  }
  if (count >= DAILY_LIMIT) return false;
  await kvSet(COUNT_KEY, JSON.stringify({ day: today, count: count + 1 }));
  return true;
}

/** "Yes, me": never ask about this payee again, and two at night stop the night check. */
export async function answeredMine(entryId: string): Promise<void> {
  const today = dateKey(new Date());
  const rows = await listTransactions({ from: new Date(`${addDays(today, -7)}T00:00:00`).toISOString(), to: new Date(`${addDays(today, 1)}T00:00:00`).toISOString() });
  const row = rows.find((r) => r.tx.id === entryId);
  if (!row) return;
  const m = await memory();
  const payee = payeeOf(row);
  if (payee && !m.trustedPayees.includes(payee)) m.trustedPayees = [...m.trustedPayees, payee].slice(-500);
  const at = new Date(row.tx.occurredAt);
  if (at.getHours() < 5) m.nightYes += 1;
  await kvSet(MEMORY_KEY, JSON.stringify(m));
}
