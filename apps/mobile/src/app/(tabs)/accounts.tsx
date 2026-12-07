import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { accountLabel } from '@/components/account-picker';
import { formatAmount, formatSummary } from '@/components/format';
import { OfflineNote } from '@/components/offline-note';
import { Button, MoneyCard, figures, makeStyles, radius, useColors } from '@/components/ui';
import { GROUPS, type AccountGroup } from '@/lib/account-groups';
import { onLedgerChange } from '@/lib/events';
import { homeCurrency } from '@/lib/home-currency';
import { homeValueOf, listAccountBalances, missingRates, type AccountBalance } from '@/lib/ledger';
import { netWorthHistory, NO_OWED, owedWorth, totalNetWorth, type NetWorthPoint, type Owed } from '@/lib/networth';
import { useSync } from '@/lib/use-sync';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Loaded {
  balances: AccountBalance[];
  owed: Owed;
  history: NetWorthPoint[];
}

async function load(): Promise<Loaded> {
  const [balances, owed] = await Promise.all([listAccountBalances(), owedWorth()]);
  return { balances, owed, history: await netWorthHistory(balances, owed) };
}

/** "Lent ₹5,000 · Borrowed ₹2,000 · ₹1,000 left out". */
function owedLine(owed: Owed): string {
  const parts = [`Lent ${formatSummary(owed.lent)}`, `Borrowed ${formatSummary(owed.borrowed)}`];
  if (owed.leftOut > 0) parts.push(`${formatSummary(owed.leftOut)} left out`);
  return parts.join(' · ');
}

/** "−₹1,200" for a negative total, so debts read as owed. */
const signedSummary = (amount: number) => (amount < 0 ? `−${formatSummary(-amount)}` : formatSummary(amount));

/**
 * NAV-1, NW-1, NW-4 (decision 0015): net worth in the home currency (NW-7)
 * with what the user owns and owes and how it moved by month, then each
 * group of accounts with its total. Every account opens its own page, and
 * each investment group opens a page with what it's worth (NW-3). Money lent
 * counts as owned and money borrowed as owed, except what the user doubts
 * will come back (NW-1).
 */
export default function Accounts() {
  const colors = useColors();
  const styles = useStyles();
  const [data, setData] = useState<Loaded>({ balances: [], owed: NO_OWED, history: [] });
  const { refresh, refreshing, syncError } = useSync();

  const reload = useCallback(() => {
    load().then(setData, () => {});
  }, []);

  useEffect(() => {
    reload();
    return onLedgerChange(reload);
  }, [reload]);

  const counted = data.balances.filter((b) => b.inNetWorth);
  const { owed } = data;
  const own = counted.filter((b) => homeValueOf(b) > 0).reduce((s, b) => s + homeValueOf(b), 0) + owed.lent;
  const owe = counted.filter((b) => homeValueOf(b) < 0).reduce((s, b) => s - homeValueOf(b), 0) + owed.borrowed;
  const worth = totalNetWorth(data.balances, owed);
  const showOwed = owed.lent > 0 || owed.borrowed > 0 || owed.leftOut > 0;
  const unrated = missingRates(data.balances);
  const previous = data.history.length >= 2 ? data.history[data.history.length - 2]!.value : null;
  const change = previous === null ? null : worth - previous;

  const sections = GROUPS.map((group) => {
    const rows = data.balances.filter(group.has);
    return { group, data: rows, total: rows.filter((b) => b.inNetWorth).reduce((s, b) => s + homeValueOf(b), 0) };
  }).filter((s) => s.data.length > 0);

  return (
    <SectionList
      sections={sections}
      keyExtractor={(b) => b.account.id}
      contentContainerStyle={styles.list}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
      ListHeaderComponent={
        <View style={styles.header}>
          <OfflineNote />
          {syncError && <Text style={styles.note}>{syncError}</Text>}
          {(data.balances.length > 0 || showOwed) && (
            <>
              <MoneyCard>
                <View style={styles.between}>
                  <Text style={styles.heroMuted}>Net worth</Text>
                  {change !== null && change !== 0 && (
                    <Text style={[styles.heroChange, change < 0 && { color: colors.heroDanger }]}>
                      {change > 0 ? '+' : '−'}
                      {formatSummary(Math.abs(change))} this month
                    </Text>
                  )}
                </View>
                <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
                  {signedSummary(worth)}
                </Text>
                {unrated.length > 0 && (
                  <Text style={styles.heroMuted}>Leaves out {unrated.map((b) => b.account.name).join(', ')} until today's exchange rate loads</Text>
                )}
                <View style={styles.heroStats}>
                  <View style={styles.grow}>
                    <Text style={styles.heroMuted}>You own</Text>
                    <Text style={styles.heroStat}>{formatSummary(own)}</Text>
                  </View>
                  <View style={styles.grow}>
                    <Text style={styles.heroMuted}>You owe</Text>
                    <Text style={styles.heroStat}>{formatSummary(owe)}</Text>
                  </View>
                </View>
              </MoneyCard>
              {showOwed && (
                <Pressable accessibilityRole="button" onPress={() => router.push('/people')} style={({ pressed }) => [styles.owed, pressed && styles.pressed]}>
                  <View style={styles.grow}>
                    <Text style={styles.name}>Lent and borrowed</Text>
                    <Text style={styles.detail} numberOfLines={1}>
                      {owedLine(owed)}
                    </Text>
                  </View>
                  <Text style={[styles.amount, owed.net < 0 && { color: colors.danger }]}>{signedSummary(owed.net)}</Text>
                </Pressable>
              )}
              {data.history.length >= 2 && (
                <View style={styles.panel}>
                  <Text style={styles.panelTitle}>Net worth by month</Text>
                  <History points={data.history} />
                </View>
              )}
            </>
          )}
        </View>
      }
      renderSectionHeader={({ section }) => <GroupHeader group={section.group} total={section.total} />}
      renderItem={({ item, index, section }) => <AccountRow item={item} first={index === 0} last={index === section.data.length - 1} />}
      ListEmptyComponent={<Text style={styles.note}>No accounts yet. Add your bank account, cash or a card to start.</Text>}
      ListFooterComponent={
        <View style={styles.actions}>
          <Button title="Add account" variant="secondary" onPress={() => router.push('/add-account')} />
          <Button title="Import investments" variant="secondary" onPress={() => router.push('/cas-import')} />
        </View>
      }
    />
  );
}

function GroupHeader({ group, total }: { group: AccountGroup; total: number }) {
  const colors = useColors();
  const styles = useStyles();
  if (!group.page) {
    return (
      <View style={styles.groupHeader}>
        <Text style={styles.groupTitle}>{group.title}</Text>
        <Text style={styles.groupTotal}>{signedSummary(total)}</Text>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${group.title}, ${signedSummary(total)}`}
      onPress={() => router.push(`/money/${group.key}`)}
      style={({ pressed }) => [styles.groupHeader, pressed && styles.pressed]}
    >
      <Text style={styles.groupTitle}>{group.title}</Text>
      <View style={styles.groupEnd}>
        <Text style={styles.groupTotal}>{signedSummary(total)}</Text>
        <Feather name="chevron-right" size={16} color={colors.muted} />
      </View>
    </Pressable>
  );
}

/**
 * One account with its value today in its own currency (NW-1), the home value
 * beside a foreign one, and any gap from the bank (LED-7).
 */
function AccountRow({ item, first, last }: { item: AccountBalance; first: boolean; last: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { account, value, reconciliation, typeLabel, homeValue } = item;
  const foreign = account.currency !== homeCurrency();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/account/${account.id}`)}
      style={({ pressed }) => [styles.row, first && styles.rowFirst, last && styles.rowLast, !first && styles.divided, pressed && styles.pressed]}
    >
      <View style={styles.grow}>
        <Text style={styles.name} numberOfLines={1}>
          {accountLabel(account)}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {[typeLabel, account.institution].filter(Boolean).join(' · ')}
        </Text>
        {reconciliation?.flagged && (
          <Text style={styles.warn} numberOfLines={1}>
            Off from the {account.type === 'credit_card' ? 'card' : 'bank'} by {formatAmount(Math.abs(reconciliation.latest.gap), account.currency)}
          </Text>
        )}
      </View>
      <View style={styles.values}>
        <Text style={[styles.amount, value < 0 && { color: colors.danger }]}>{formatAmount(value, account.currency)}</Text>
        {foreign && homeValue !== null && <Text style={styles.detail}>{signedSummary(homeValue)}</Text>}
      </View>
    </Pressable>
  );
}

/** NW-4: net worth at the end of each recent month, as bars scaled between the lowest and highest month. */
function History({ points }: { points: NetWorthPoint[] }) {
  const colors = useColors();
  const styles = useStyles();
  const values = points.map((p) => p.value);
  const low = Math.min(0, ...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  const label = (month: string) => MONTH_NAMES[Number(month.slice(5)) - 1];
  return (
    <View style={styles.history} accessible accessibilityLabel={`Net worth by month: ${points.map((p) => `${label(p.month)} ${signedSummary(p.value)}`).join(', ')}`}>
      {points.map((p, i) => {
        const latest = i === points.length - 1;
        return (
          <View key={p.month} style={styles.historyColumn}>
            <View style={styles.historyTrack}>
              <View
                style={[
                  styles.historyBar,
                  { height: `${Math.max(4, ((p.value - low) / span) * 100)}%` },
                  { backgroundColor: p.value < 0 ? colors.danger : latest ? colors.primary : colors.track },
                ]}
              />
            </View>
            <Text style={[styles.historyLabel, latest && styles.historyLabelOn]}>{label(p.month)}</Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  list: { padding: 16, paddingBottom: 48 },
  header: { gap: 12 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20, marginVertical: 8 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  heroMuted: { fontSize: 13, color: colors.heroMuted, lineHeight: 18 },
  heroChange: { fontSize: 13, fontWeight: '600', color: colors.heroAccent, ...figures },
  heroAmount: { fontSize: 36, fontWeight: '700', color: colors.heroText, letterSpacing: -1, ...figures },
  heroStats: { flexDirection: 'row', gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.heroLine },
  heroStat: { fontSize: 15, fontWeight: '600', color: colors.heroText, marginTop: 2, ...figures },
  panel: { padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 },
  panelTitle: { fontSize: 13, fontWeight: '600', color: colors.muted },
  history: { flexDirection: 'row', gap: 8, height: 72 },
  historyColumn: { flex: 1, alignItems: 'center', gap: 4 },
  historyTrack: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  historyBar: { width: '100%', borderRadius: 4 },
  historyLabel: { fontSize: 11, color: colors.muted },
  historyLabelOn: { color: colors.text, fontWeight: '600' },
  groupHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingTop: 20, paddingBottom: 6 },
  groupTitle: { fontSize: 13, fontWeight: '600', color: colors.muted },
  groupTotal: { fontSize: 13, fontWeight: '600', color: colors.muted, ...figures },
  groupEnd: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
  },
  rowFirst: { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  rowLast: { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  pressed: { opacity: 0.7 },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  detail: { fontSize: 13, color: colors.muted, marginTop: 2, ...figures },
  warn: { fontSize: 12, color: colors.warning, fontWeight: '500', marginTop: 2, ...figures },
  values: { alignItems: 'flex-end' },
  owed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  amount: { fontSize: 15, fontWeight: '600', color: colors.text, ...figures },
  actions: { marginTop: 20, gap: 12 },
}));
