import { addDays, dateKey, type CurrencyCode, type DateKey, type Paise } from '@money-plant/core';
import { cardBillsDue } from './cards';
import { homeCurrency } from './home-currency';
import { today, upcomingPayments } from './recurring';

export interface DueItem {
  /** The day it shows on: overdue items show on today. */
  date: DateKey;
  overdue: boolean;
  title: string;
  amount: Paise;
  /** The amount's own currency (decision 0017). */
  currency: CurrencyCode;
  /** Money in: someone pays the user back. */
  incoming: boolean;
  href: `/recurring/${string}` | `/account/${string}`;
}

/** HOME-1: bills, EMIs and card bills due in the next 7 days, today first. */
export async function weekAhead(): Promise<{ days: DateKey[]; items: DueItem[] }> {
  const start = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const [payments, cards] = await Promise.all([upcomingPayments(6), cardBillsDue(start).catch(() => [])]);
  const items: DueItem[] = payments.map((u) => ({
    date: u.days < 0 ? start : addDays(start, u.days),
    overdue: u.overdue,
    title: u.item.name,
    amount: u.item.amount,
    currency: u.item.currency ?? homeCurrency(),
    incoming: false,
    href: `/recurring/${u.item.id}`,
  }));
  // Decision 0024: a card bill shows until the payments into the card clear it.
  for (const { account, status } of cards) {
    const daysLeft = status.daysLeft ?? 0;
    items.push({
      date: daysLeft < 0 ? start : addDays(start, daysLeft),
      overdue: daysLeft < 0,
      title: `${account.name} bill`,
      amount: status.remaining,
      currency: account.currency as CurrencyCode,
      incoming: false,
      href: `/account/${account.id}`,
    });
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || Number(b.overdue) - Number(a.overdue));
  return { days, items };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Overdue", "Today", "Tomorrow" or "Mon, 30 Nov", in the phone's time zone. */
export function dueDayLabel(item: Pick<DueItem, 'date' | 'overdue'>, now = new Date()): string {
  if (item.overdue) return 'Overdue';
  const todayKey = dateKey(now);
  if (item.date === todayKey) return 'Today';
  if (item.date === addDays(todayKey, 1)) return 'Tomorrow';
  const date = new Date(`${item.date}T12:00:00`);
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${SHORT_MONTHS[date.getMonth()]}`;
}

/** Overdue, today or tomorrow: shown in the warning colour. */
export function dueSoon(item: Pick<DueItem, 'date' | 'overdue'>, now = new Date()): boolean {
  const todayKey = dateKey(now);
  return item.overdue || item.date === todayKey || item.date === addDays(todayKey, 1);
}
