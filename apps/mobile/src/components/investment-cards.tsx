import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import { isBalanceScheme, paise, SCHEMES, type Paise, type SchemeKind } from '@money-plant/core';
import type { LocalDeposit } from '@money-plant/db-schema';
import type { MarketAccountValue } from '@/lib/demat';
import { depositValue } from '@/lib/deposits';
import { formatAmount, formatDate, formatE4 } from './format';
import { Button, figures, makeStyles, radius } from './ui';

/** Deposits, funds, shares and NPS are in rupees (decision 0017). */
export const rupees = (amount: number) => formatAmount(amount, 'INR');
/** A NAV or price kept as an integer scaled by 10^4, as "₹1,234.56". */
export const formatPrice = (e4: number) => `₹${formatE4(e4, 4, 2)}`;
/** A calendar date like "2026-10-18" as "18 Oct 2026". */
export const onDate = (key: string) => formatDate(`${key}T12:00:00`);
/** A rate in basis points as "7.25%". */
export const rateText = (bp: number) => `${formatE4(bp * 100, 2)}%`;

/** "1st", "2nd", "23rd". */
export function ordinal(day: number): string {
  const tens = day % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th');
  return `${day}${suffix}`;
}

export function Line({ label, amount }: { label: string; amount: Paise }) {
  const styles = useStyles();
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineAmount}>{rupees(amount)}</Text>
    </View>
  );
}

/** NW-2, NW-6: what went in, interest so far and maturity; or a prompt to add the terms. */
export function DepositCard({ accountId, deposit, balance, value }: { accountId: string; deposit: LocalDeposit | null; balance: Paise; value: Paise }) {
  const styles = useStyles();
  const open = () => router.push(`/deposit?account=${accountId}`);
  if (!deposit) {
    return (
      <View style={styles.card}>
        <Text style={styles.cardText}>Add the interest rate and dates, and the app works out interest, maturity and reminders.</Text>
        <Button title="Add the terms" onPress={open} />
      </View>
    );
  }
  if (isBalanceScheme(deposit.kind)) {
    const info = SCHEMES[deposit.kind as SchemeKind];
    return (
      <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        <Line label="Balance" amount={balance} />
        <Line label={`Interest not yet in the balance, at ${rateText(deposit.rateBp)}`} amount={paise(value - balance)} />
        <Text style={styles.note}>
          {info.label}: interest on each month's balance after the 5th, added every 31 March. An estimate until your passbook shows it
          {deposit.kind === 'epf' ? '' : `; matures on ${onDate(deposit.maturityDate)}`}. Tap to change the terms.
        </Text>
      </Pressable>
    );
  }
  const { interest, maturity } = depositValue(deposit);
  const matures = onDate(deposit.maturityDate);
  return (
    <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      {deposit.closedAt ? (
        <Text style={styles.cardText}>Matured on {matures}. The payout is in your account and the interest is recorded as income.</Text>
      ) : (
        <>
          <Line label="Paid in" amount={balance} />
          <Line label={`Interest so far at ${rateText(deposit.rateBp)}`} amount={interest} />
          <Line label={`At maturity, ${matures}`} amount={maturity} />
          <Text style={styles.note}>Interest is an estimate until the bank pays it. Tap to change the terms.</Text>
        </>
      )}
    </Pressable>
  );
}

const KIND_LABEL: Record<string, string> = { share: 'Share', etf: 'ETF', gold_bond: 'Gold bond', bond: 'Bond', fund: 'Mutual fund', nps: 'NPS' };

/** NW-5, NW-6: each share, ETF, bond or NPS scheme at its latest price, with what was paid where known. */
export function HoldingsCard({ market }: { market: MarketAccountValue }) {
  const styles = useStyles();
  const asOf = market.holdings[0]?.holding.asOf;
  return (
    <View style={styles.card}>
      {market.gain !== null && (
        <>
          <Line label="Invested" amount={market.invested} />
          <Line label={market.gain >= 0 ? 'Gain' : 'Loss'} amount={paise(Math.abs(market.gain))} />
        </>
      )}
      {market.missingCost > 0 && (
        <Text style={styles.note}>
          {market.missingCost === market.holdings.length
            ? 'Add what you paid for each holding to see your gain.'
            : `Gain leaves out ${market.missingCost} ${market.missingCost === 1 ? 'holding' : 'holdings'} with no price paid yet.`}
        </Text>
      )}
      {market.holdings.map(({ holding, priceE4, priceDate, value }) => (
        <Pressable
          key={holding.id}
          accessibilityRole="button"
          onPress={() => router.push(`/holding-cost?id=${holding.id}`)}
          style={({ pressed }) => [styles.holding, pressed && styles.pressed]}
        >
          <View style={styles.grow}>
            <Text style={styles.holdingName} numberOfLines={2}>
              {holding.symbol ?? holding.scheme}
            </Text>
            <Text style={styles.note}>
              {KIND_LABEL[holding.kind]} · {formatE4(holding.unitsE4, 4)} units
              {priceE4 !== null ? ` at ${formatPrice(priceE4)}` : ''}
              {priceDate ? ` on ${onDate(priceDate)}` : ''}
            </Text>
            <Text style={[styles.note, holding.costKnown === 0 && styles.link]}>
              {holding.costKnown === 1 ? `Paid ${rupees(holding.costPaise)}` : 'Add what you paid'}
            </Text>
          </View>
          <Text style={styles.lineAmount}>{rupees(value)}</Text>
        </Pressable>
      ))}
      <Text style={styles.note}>Units as on {asOf ? onDate(asOf) : 'the statement'}. Import a newer NSDL or CDSL statement to update them.</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: { padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 },
  pressed: { opacity: 0.75 },
  cardText: { fontSize: 14, color: colors.text, lineHeight: 20 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  lineLabel: { fontSize: 14, color: colors.muted, flex: 1 },
  lineAmount: { fontSize: 14, fontWeight: '600', color: colors.text, ...figures },
  note: { fontSize: 12, color: colors.muted, lineHeight: 17 },
  link: { color: colors.primary, fontWeight: '600' },
  holding: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  holdingName: { fontSize: 14, fontWeight: '500', color: colors.text },
  grow: { flex: 1, minWidth: 0 },
}));
