import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import { cleanCounterparty } from '@money-plant/parser';
import { isEstimated } from '@money-plant/matcher';
import type { TransactionRow } from '@/lib/ledger';
import Feather from '@expo/vector-icons/Feather';
import { CategoryIcon } from './category-icon';
import { Initial, figures, useColors, makeStyles, type Palette } from './ui';
import { formatAmount, formatSigned, formatTime } from './format';

export function transactionTitle({ tx, legs }: TransactionRow): string {
  if (tx.kind === 'transfer') {
    const from = legs.find((leg) => leg.amount < 0)?.accountName ?? '?';
    const to = legs.find((leg) => leg.amount > 0)?.accountName ?? '?';
    return `${from} → ${to}`;
  }
  // Older entries may carry the user's own account as the payee ("ICICI Bank Savings Account XX798").
  const payee = tx.counterparty ? cleanCounterparty(tx.counterparty) : null;
  if (payee) return payee;
  const fields = tx.sources.find((s) => s.kind === 'sms')?.parsedFields ?? tx.sources[0]?.parsedFields;
  const vpa = typeof fields?.vpa === 'string' ? fields.vpa : null;
  const incoming = tx.kind === 'income';
  if (vpa) return `UPI ${incoming ? 'from' : 'to'} ${vpa}`;
  const channel = typeof fields?.channel === 'string' ? fields.channel : null;
  return (incoming ? CHANNEL_IN : CHANNEL_OUT)[channel ?? 'other'] ?? (incoming ? 'Money in' : 'Money out');
}

const CHANNEL_OUT: Record<string, string> = {
  upi: 'UPI payment',
  card: 'Card payment',
  neft: 'NEFT transfer out',
  imps: 'IMPS transfer out',
  rtgs: 'RTGS transfer out',
  atm: 'Cash withdrawal',
};
const CHANNEL_IN: Record<string, string> = {
  upi: 'UPI received',
  card: 'Card refund',
  neft: 'NEFT received',
  imps: 'IMPS received',
  rtgs: 'RTGS received',
};

/** The entry's amount as shown in lists, in its own currency (decision 0017): transfers unsigned, money out with a minus, money in with a plus. */
export function displayAmount({ tx, legs, settled }: TransactionRow, colors: Palette): { text: string; color: string } {
  // Someone else paid (SPL-2): no account of the user's moved, so their share shows as money out.
  const moved = tx.postings.reduce((sum, p) => sum + Math.max(0, p.amount), 0);
  const amount = legs[0]?.amount ?? -moved;
  const currency = legs[0]?.currency ?? tx.postings[0]?.currency ?? 'INR';
  // Settled another way or from before the app (decisions 0027, 0032): nothing moved, so the amount is muted and unsigned.
  if (settled) return { text: formatAmount(moved, currency), color: colors.muted };
  if (tx.kind === 'transfer') {
    // Between currencies: what left and what arrived, "₹83,500 → $1,000".
    const into = legs.find((leg) => leg.amount > 0 && leg.currency !== currency);
    const text = into ? `${formatAmount(Math.abs(amount), currency)} → ${formatAmount(into.amount, into.currency)}` : formatAmount(Math.abs(amount), currency);
    return { text, color: colors.muted };
  }
  return { text: formatSigned(amount, currency), color: amount > 0 ? colors.primary : colors.text };
}

/**
 * One ledger entry in a list, with its category's icon. Transfers are muted;
 * money out is plain, money in is green. `showTime` is for lists already
 * grouped by day; otherwise the account is shown.
 */
export function TransactionItem({ row, showTime }: { row: TransactionRow; showTime?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { tx, legs } = row;
  const payee = transactionTitle(row);
  // HOME-2: the user's note is what they recall an entry by, so it leads when there is one.
  const note = tx.note?.trim() || null;
  const title = note ?? payee;
  const { text, color } = displayAmount(row, colors);
  const detail = tx.kind === 'transfer' ? 'Transfer' : row.fromBefore ? 'From before the app' : row.settled ? 'Settled another way' : (row.category?.name ?? 'No category');
  const pick = tx.kind !== 'transfer' && tx.status === 'pending' && !row.category;
  const where = showTime ? formatTime(tx.occurredAt) : tx.kind !== 'transfer' ? legs[0]?.accountName : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/transaction/${tx.id}`)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {tx.kind === 'transfer' || row.settled ? (
        <View style={styles.transfer}>
          <Feather name={row.fromBefore ? 'clock' : row.settled ? 'check-circle' : 'repeat'} size={16} color={colors.muted} />
        </View>
      ) : row.category ? (
        <CategoryIcon category={row.category.look} size={40} />
      ) : (
        <Initial name={payee} />
      )}
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {note ? `${payee} · ` : ''}
          {/* HOME-2: an entry still waiting for a category says so in amber. */}
          {pick ? <Text style={styles.pick}>Pick a category</Text> : detail}
          {where ? ` · ${where}` : ''}
          {tx.status === 'pending' && !pick ? ' · to review' : ''}
          {isEstimated(tx) ? ' · estimated rate' : ''}
        </Text>
      </View>
      <Text style={[styles.amount, figures, { color }]}>{text}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 8 },
  pressed: { opacity: 0.6 },
  transfer: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: '500', color: colors.text },
  meta: { fontSize: 13, color: colors.muted, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '600' },
  pick: { color: colors.warning, fontWeight: '600' },
}));
