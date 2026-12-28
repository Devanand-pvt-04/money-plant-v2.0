import { dateKey, isPaydayCredit, paise } from '@money-plant/core';
import type { IngestResult } from '@money-plant/matcher';
import { formatAmount } from '@/components/format';
import { planFor } from './goals';
import { homeCurrency } from './home-currency';
import { kvGet, kvSet } from './kv';
import { getTransaction } from './ledger';
import { notify } from './notifications';
import { loadSafeToSpend } from './safe-to-spend';

/**
 * BUD-7 (decision 0064): when a credit like the usual income lands in a
 * spending account, one notification plans it: what is booked, a set-aside
 * per goal, and what is safe to spend. Once a month; Settings turns it off
 * on this phone.
 */

const OFF_KEY = 'payday.off';
const LAST_KEY = 'payday.last';

export async function paydayPlanOn(): Promise<boolean> {
  return (await kvGet(OFF_KEY)) !== '1';
}

export async function setPaydayPlanOn(on: boolean): Promise<void> {
  await kvSet(OFF_KEY, on ? '0' : '1');
}

const list = (names: string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export async function notifyPayday(result: IngestResult | null): Promise<void> {
  if (!result || result.outcome !== 'created' || !(await paydayPlanOn())) return;
  const row = await getTransaction(result.transactionId);
  if (!row || row.tx.kind !== 'income' || row.legs.length !== 1) return;
  const leg = row.legs[0]!;
  if (leg.amount <= 0 || leg.currency !== homeCurrency()) return;
  const month = dateKey(new Date(row.tx.occurredAt)).slice(0, 7);
  if ((await kvGet(LAST_KEY)) === month) return;
  const safe = await loadSafeToSpend();
  if (!safe.accounts.some((b) => b.account.id === leg.accountId)) return;
  const usual = safe.income.amount ?? safe.income.guess?.amount ?? null;
  const day = safe.income.guess?.day ?? null;
  if (safe.income.from === 'month-end' || usual === null || day === null) return;
  if (!isPaydayCredit({ date: dateKey(new Date(row.tx.occurredAt)), amount: paise(leg.amount) }, { day, amount: usual })) return;
  await kvSet(LAST_KEY, month);

  const money = (amount: number) => formatAmount(amount, homeCurrency());
  const { plan } = await planFor(safe.forecast.safe);
  const booked = [...new Set(safe.forecast.days.flatMap((d) => d.items).filter((i) => i.kind === 'bill' || i.kind === 'card').map((i) => i.title))];
  const parts = [
    booked.length > 0 ? `Booked: ${list(booked.slice(0, 3))}${booked.length > 3 ? ` and ${booked.length - 3} more` : ''}.` : null,
    plan.lines.length > 0 ? `Set aside: ${list(plan.lines.slice(0, 3).map((l) => `${l.name} ${money(l.amount)}`))}.` : null,
    `Safe to spend: ${money(plan.safeAfter)}.`,
  ];
  await notify({
    channel: 'reminders',
    title: `${money(leg.amount)} arrived`,
    body: parts.filter(Boolean).join(' '),
    data: { url: '/payday' },
  });
}
