import { useEffect, useState, type ReactElement } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { Stack } from 'expo-router';
import { dateKey, daysBetween, paise, sipDue, type SipOrder } from '@money-plant/core';
import type { LocalHolding } from '@money-plant/db-schema';
import { fetchNavHistory, type FundPage } from '@/lib/fund-chart';
import { sipDayIsGuess, type FundValue } from '@/lib/funds';
import type { AccountBalance } from '@/lib/ledger';
import { formatE4, formatSummary } from './format';
import { formatPrice, onDate, ordinal, rupees } from './investment-cards';
import { LineChart } from './line-chart';
import { OrderSheet, SipSheet } from './sip-sheets';
import { MoneyCard, figures, makeStyles, radius, useColors } from './ui';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (key: string) => `${Number(key.slice(8, 10))} ${SHORT_MONTHS[Number(key.slice(5, 7)) - 1]}`;
const units = (e4: number) => formatE4(Math.abs(e4), 3);
/** Decision 0054: Due, then the three stages of decision 0031. */
const STEPS = ['Due', 'Debited', 'In progress', 'Allotted'] as const;

function Steps({ reached }: { reached: number }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.orderSteps}>
      {STEPS.map((step, i) => (
        <View key={step} style={styles.orderStep}>
          <View style={[styles.orderDot, { backgroundColor: i <= reached ? colors.primary : colors.divider }]} />
          <Text style={[styles.orderStepText, i === reached && styles.orderStepOn]}>{step}</Text>
        </View>
      ))}
    </View>
  );
}

function SmallButton({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.small, pressed && styles.pressed]}>
      <Text style={styles.smallText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Decision 0031: where a SIP payment's order stands. Paid and in progress
 * until AMFI publishes the NAV of its day, then units at that NAV.
 */
function OrderStatus({ order, onConfirm }: { order: SipOrder; onConfirm: (order: SipOrder, focus: 'units' | 'day') => void }) {
  const styles = useStyles();
  const reached = order.stage === 'in_progress' ? 2 : 3;
  const bought = `${units(order.unitsE4)} units`;
  const detail =
    order.stage === 'confirmed'
      ? `${bought} at ${formatPrice(order.navE4!)}, the NAV of ${shortDate(order.navDate)} · Confirmed by you`
      : order.stage === 'allotted'
        ? `About ${bought} at ${formatPrice(order.navE4!)}, the NAV of ${shortDate(order.navDate)} (worked out)`
        : order.stage === 'estimated'
          ? `About ${bought}, estimated: the NAV of ${shortDate(order.navDate)} didn't arrive`
          : `Units at the NAV of ${shortDate(order.navDate)}, once it's out`;
  return (
    <View style={styles.orderStatus}>
      <Steps reached={reached} />
      <Text style={styles.meta}>{detail}</Text>
      {order.id ? (
        <View style={styles.orderActions}>
          {order.stage === 'confirmed' ? (
            <SmallButton label="Change" onPress={() => onConfirm(order, 'units')} />
          ) : (
            <>
              <SmallButton label="Enter exact units" onPress={() => onConfirm(order, 'units')} />
              <SmallButton label="Wrong NAV day" onPress={() => onConfirm(order, 'day')} />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** Decision 0054: the next SIP's Due stage, or a SIP day that passed with no debit seen. */
function DueCard({ day, amount, orders, asOf }: { day: number; amount: number; orders: readonly SipOrder[]; asOf: string }) {
  const styles = useStyles();
  const today = dateKey(new Date());
  const due = sipDue(day, today, orders, asOf as typeof today);
  const days = daysBetween(today, due.on);
  const when = days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : days > 1 ? `Due in ${days} days` : 'Waiting for the debit';
  return (
    <View style={styles.due}>
      <View style={styles.dueHead}>
        <Text style={styles.historyTitle}>SIP · {shortDate(due.on)}</Text>
        <Text style={styles.historyAmount}>{rupees(amount)}</Text>
      </View>
      <Steps reached={0} />
      <Text style={styles.meta}>
        {due.state === 'late'
          ? `No debit seen for the ${shortDate(due.on)} SIP yet. If it's stopped, mark it stopped above.`
          : `${when}. It moves to Debited when your bank's message arrives.`}
      </Text>
    </View>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.tile}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/**
 * NW-3 (decision 0015): a mutual fund's page. Value and gain, 12 months of
 * value against money put in, the numbers, the SIP and the history, with
 * each SIP payment's order stage (decision 0031).
 */
export function FundView({ balance: item, fund, page, footer }: { balance: AccountBalance; fund: { holding: LocalHolding; value: FundValue }; page: FundPage; footer: ReactElement }) {
  const colors = useColors();
  const styles = useStyles();
  const { account } = item;
  const { holding, value } = fund;
  useEffect(() => {
    fetchNavHistory().catch(() => {});
  }, []);
  const invested = value.value - value.gain;
  const unitsE4 = holding.unitsE4 + value.estimatedUnitsE4;
  // Tenths of a percent, kept whole.
  const tenths = invested > 0 ? Math.round((value.gain * 1000) / invested) : null;
  const avgCost = unitsE4 > 0 ? Math.round((invested * 10_000) / unitsE4) : null;
  const chart = page.chart;
  const [sipOpen, setSipOpen] = useState(false);
  const [confirming, setConfirming] = useState<{ order: SipOrder; focus: 'units' | 'day' } | null>(null);
  const [guess, setGuess] = useState(false);
  useEffect(() => {
    sipDayIsGuess(account.id).then(setGuess, () => setGuess(false));
  }, [account.id, holding.sipDay]);
  const onConfirm = (order: SipOrder, focus: 'units' | 'day') => setConfirming({ order, focus });
  const hasSip = !!holding.sipPaise && !!holding.sipDay;
  const first = chart[0];
  const last = chart[chart.length - 1];
  return (
    <FlatList
      style={styles.screen}
      data={page.history}
      keyExtractor={(row, i) => `${row.date}-${i}`}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.header}>
          <Stack.Screen options={{ title: '' }} />
          <View style={styles.fundTitle}>
            <Text style={styles.fundName}>{account.name}</Text>
            <Text style={styles.meta} numberOfLines={2}>
              {holding.scheme !== account.name ? holding.scheme : (holding.amc ?? '')}
              {holding.folio ? ` · folio ••${holding.folio.replace(/\s/g, '').slice(-4)}` : ''}
            </Text>
          </View>
          <MoneyCard style={styles.fundCard}>
            <View style={styles.fundValue}>
              <Text style={styles.heroAmount}>{formatSummary(value.value, 'INR')}</Text>
              <Text style={[styles.fundGain, value.gain < 0 && { color: colors.heroDanger }]}>
                {value.gain >= 0 ? '+' : '−'}
                {formatSummary(Math.abs(value.gain), 'INR')}
                {tenths !== null ? ` · ${formatE4(Math.abs(tenths) * 1000, 1, 1)}%` : ''}
              </Text>
            </View>
            {chart.length >= 2 && first && last ? (
              <>
                <LineChart
                  height={84}
                  label={`Value over ${chart.length} months, from ${rupees(first.value)} to ${rupees(last.value)}, against ${rupees(last.invested)} put in`}
                  series={[
                    { values: chart.map((p) => p.invested), color: colors.heroMuted, thickness: 1.5 },
                    { values: chart.map((p) => p.value), color: colors.heroAccent, thickness: 2.5 },
                  ]}
                />
                <View style={styles.legend}>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendLine, { backgroundColor: colors.heroAccent }]} />
                    <Text style={styles.heroMuted}>Value</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendLine, styles.legendThin, { backgroundColor: colors.heroMuted }]} />
                    <Text style={styles.heroMuted}>What you put in</Text>
                  </View>
                  <Text style={[styles.heroMuted, styles.legendEnd]}>{SHORT_MONTHS[Number(first.month.slice(5)) - 1]} to now</Text>
                </View>
              </>
            ) : (
              <Text style={styles.heroMuted}>The chart fills in as month-end prices arrive.</Text>
            )}
            {!page.hasStatementHistory && <Text style={styles.heroMuted}>Import your CAS again to see the months before it.</Text>}
          </MoneyCard>
          <View style={styles.tiles}>
            <Tile label="Units" value={units(unitsE4)} />
            <Tile label="NAV today" value={value.navE4 !== null ? formatPrice(value.navE4) : '–'} />
            <Tile label="Invested" value={formatSummary(invested, 'INR')} />
            <Tile label="Average cost" value={avgCost !== null ? `${rupees(avgCost)} a unit` : '–'} />
          </View>
          {hasSip && holding.unitsE4 > 0 ? (
            <>
              <View style={styles.sip}>
                <Feather name="repeat" size={18} color={colors.primary} />
                <View style={styles.grow}>
                  <Text style={styles.sipTitle}>
                    SIP {rupees(holding.sipPaise!)} on the {ordinal(holding.sipDay!)}
                  </Text>
                  <Text style={styles.meta}>
                    {guess ? "From your statement, which may show the day units were priced. Check it's your debit day." : holding.sipUserSet === 1 ? 'Set by you' : 'The day it leaves your bank'}
                  </Text>
                </View>
                <SmallButton label="Change" onPress={() => setSipOpen(true)} />
              </View>
              <DueCard day={holding.sipDay!} amount={holding.sipPaise!} orders={value.orders} asOf={holding.asOf} />
            </>
          ) : holding.unitsE4 > 0 ? (
            <Pressable accessibilityRole="button" onPress={() => setSipOpen(true)} style={({ pressed }) => [styles.sip, pressed && styles.pressed]}>
              <Feather name="repeat" size={18} color={colors.muted} />
              <Text style={[styles.meta, styles.grow]}>{holding.sipUserSet === 1 ? 'SIP stopped. Tap to start it again.' : 'Add a SIP'}</Text>
            </Pressable>
          ) : null}
          <SipSheet accountId={account.id} current={{ day: holding.sipDay, amount: holding.sipPaise === null ? null : paise(holding.sipPaise) }} visible={sipOpen} onClose={() => setSipOpen(false)} />
          <OrderSheet accountId={account.id} order={confirming?.order ?? null} focus={confirming?.focus ?? 'units'} onClose={() => setConfirming(null)} />
          {page.history.length > 0 && <Text style={styles.section}>HISTORY</Text>}
        </View>
      }
      renderItem={({ item: row, index }) => (
        <View style={[styles.historyRow, index > 0 && styles.historyDivided]}>
          <View style={styles.grow}>
            <Text style={styles.historyTitle}>
              {row.label} · {shortDate(row.date)}
            </Text>
            {row.order ? (
              <OrderStatus order={row.order} onConfirm={onConfirm} />
            ) : (
              <Text style={styles.meta}>
                {row.estimated ? 'Units estimated until your next CAS' : `${units(row.unitsE4 ?? 0)} units${row.navE4 ? ` at ${formatPrice(row.navE4)}` : ''}`}
              </Text>
            )}
          </View>
          {row.amount !== null && <Text style={styles.historyAmount}>{rupees(row.amount)}</Text>}
        </View>
      )}
      ListFooterComponent={
        <>
          <Text style={[styles.meta, styles.fundNote]}>
            Units from your CAS of {onDate(holding.asOf)}
            {value.navDate ? ` · NAV of ${onDate(value.navDate)}` : ''}. Import a newer CAS to update them.
          </Text>
          {footer}
        </>
      }
    />
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 48 },
  header: { gap: 14, marginBottom: 4 },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  grow: { flex: 1, minWidth: 0 },
  heroMuted: { fontSize: 13, color: colors.heroMuted, lineHeight: 18 },
  heroAmount: { fontSize: 34, fontWeight: '700', color: colors.heroText, letterSpacing: -1, ...figures },
  section: { fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 0.3, marginTop: 4 },
  fundTitle: { gap: 2, paddingHorizontal: 4 },
  fundName: { fontSize: 20, fontWeight: '700', color: colors.text },
  fundCard: { gap: 10 },
  fundValue: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 10 },
  fundGain: { fontSize: 14, fontWeight: '600', color: colors.heroAccent, ...figures },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLine: { width: 14, height: 3, borderRadius: 2 },
  legendThin: { height: 2 },
  legendEnd: { flex: 1, textAlign: 'right' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48.8%', paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  tileValue: { fontSize: 15, fontWeight: '600', color: colors.text, marginTop: 2, ...figures },
  sip: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  sipTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  historyDivided: { borderTopWidth: 1, borderTopColor: colors.divider },
  historyTitle: { fontSize: 14, fontWeight: '500', color: colors.text },
  historyAmount: { fontSize: 14, fontWeight: '600', color: colors.text, ...figures },
  orderStatus: { gap: 4, marginTop: 2 },
  orderSteps: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 },
  orderActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  small: { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  smallText: { fontSize: 13, fontWeight: '600', color: colors.text },
  pressed: { opacity: 0.75 },
  due: { gap: 6, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  dueHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  orderStep: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  orderDot: { width: 6, height: 6, borderRadius: 3 },
  orderStepText: { fontSize: 12, color: colors.muted },
  orderStepOn: { color: colors.text, fontWeight: '600' },
  fundNote: { marginTop: 16, textAlign: 'center' },
}));
