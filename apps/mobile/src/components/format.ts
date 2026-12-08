import { currencyInfo, formatMoney, type CurrencyCode } from '@money-plant/core';
import { homeCurrency } from '@/lib/home-currency';
import { roundSummaries } from '@/lib/rounding';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Whole units, "₹1,250" or "$1,250", in the amount's own currency. */
export function formatWhole(amount: number, currency: CurrencyCode): string {
  const { decimals } = currencyInfo(currency);
  const unit = 10 ** decimals;
  const rounded = Math.round(amount / unit) * unit;
  const text = formatMoney(rounded, currency);
  return decimals ? text.slice(0, -(decimals + 1)) : text;
}

/** "₹480" or "₹480.50": exact, without ".00" noise. */
export function formatAmount(amount: number, currency: CurrencyCode): string {
  const unit = 10 ** currencyInfo(currency).decimals;
  return amount % unit === 0 ? formatWhole(amount, currency) : formatMoney(amount, currency);
}

/** "1:42 pm". */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** "Today", "Yesterday" or "Mon, 20 Oct", for grouping a list by day. */
export function formatDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const name = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${name}, ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}

/** "Today, 9:05 am". */
export function formatWhen(iso: string): string {
  return `${formatDay(iso)}, ${formatTime(iso)}`;
}

/** Money out as "−₹480", money in as "+₹480". */
export function formatSigned(amount: number, currency: CurrencyCode): string {
  return `${amount < 0 ? '−' : '+'}${formatAmount(Math.abs(amount), currency)}`;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "October 2026" for "2026-10". */
export function formatMonth(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
}

/** "21 Oct 2026". */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Like formatAmount, in the home currency unless another is given: budgets and totals are kept in it. */
export function formatHome(amount: number, currency: CurrencyCode = homeCurrency()): string {
  return formatAmount(amount, currency);
}

/**
 * A total, balance or chart figure, in the home currency unless another is
 * given: whole units while Settings → Round off totals is on (the default),
 * exact like formatAmount when it's off.
 */
export function formatSummary(amount: number, currency: CurrencyCode = homeCurrency()): string {
  return roundSummaries() ? formatWhole(amount, currency) : formatAmount(amount, currency);
}

/**
 * A number kept as an integer scaled by 10^4 (fund units, NAVs, prices), as
 * "1,234.5678", rounded half up to `maxDecimals` and padded to `minDecimals`,
 * without floating point.
 */
export function formatE4(e4: number, maxDecimals: number, minDecimals = 0): string {
  const drop = 10 ** (4 - maxDecimals);
  const sign = e4 < 0 ? '-' : '';
  const rounded = Math.floor((Math.abs(e4) + drop / 2) / drop);
  const scale = 10 ** maxDecimals;
  const whole = Math.floor(rounded / scale).toLocaleString('en-IN');
  let fraction = maxDecimals > 0 ? String(rounded % scale).padStart(maxDecimals, '0') : '';
  while (fraction.length > minDecimals && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** About how long checking `count` entries in Review takes, at a few seconds each. */
export function reviewTime(count: number): string {
  const minutes = Math.round((count * 8) / 60);
  if (minutes < 1) return 'under a minute';
  if (minutes < 90) return `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return `about ${Math.round(minutes / 60)} hours`;
}
