import { useCallback } from 'react';
import { AppState, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { formatMonth, formatAmount, reviewTime, formatSummary } from '@/components/format';
import { SetupCard } from '@/components/setup-card';
import { TransactionItem } from '@/components/transaction-item';
import { Avatar, useMe } from '@/components/avatar';
import { OfflineNote } from '@/components/offline-note';
import { ErrorText, MoneyCard, ProgressBar, figures, radius, useColors, makeStyles } from '@/components/ui';
import { gapIsDue } from '@/lib/cards';
import { ensureDefaultCategories } from '@/lib/categories';
import { currentMonth, incomeThisMonth, monthOverview, type BudgetLine } from '@/lib/budgets';
import { hasImportedInbox } from '@/lib/capture';
import { countPending, listAccountBalances, listLatestTransactions, type AccountBalance, type TransactionRow } from '@/lib/ledger';
import { displayName } from '@/lib/me';
import { owedSummary, type OwedSummary } from '@/lib/shared';
import { catchUpDue, usePullToRefresh } from '@/lib/use-sync';
import { captureQuestions } from '@/lib/senders';
import { setupState, type SetupState } from '@/lib/setup';
import { useLedger } from '@/lib/use-ledger';
import { daysUntil, loadSafeToSpend, type SafeToSpend } from '@/lib/safe-to-spend';
import { LineChart } from '@/components/line-chart';
import { LeakNote } from '@/components/leak-notes';
import { loadLeaks, type LeakData } from '@/lib/leaks';
import { dateKey, homeLeaks } from '@money-plant/core';
import { dueDayLabel, dueSoon, weekAhead, type DueItem } from '@/lib/week';
import { hasSmsPermission, isSmsReaderAvailable } from '../../../modules/sms-reader';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let categoriesReady = false;

async function loadHome() {
  if (!categoriesReady) {
    await ensureDefaultCategories();
    categoriesReady = true;
  }
  const month = currentMonth();
  const [balances, pending, imported, overview, income, week, recent, owed, setup, safe, leaks] = await Promise.all([
    listAccountBalances(),
    // LED-6: entries waiting for a look, and senders waiting for their account.
    Promise.all([countPending(), captureQuestions().then((q) => q.senders.length, () => 0)]).then(([a, b]) => a + b),
    hasImportedInbox(),
    monthOverview(month),
    incomeThisMonth(month),
    weekAhead(),
    listLatestTransactions(3),
    owedSummary(),
    setupState().catch(() => null),
    // HOME-6: never holds up Home; a failure just leaves the card out.
    loadSafeToSpend().catch(() => null),
    // HOME-5: the same, for "Worth a look".
    loadLeaks().catch(() => null),
  ]);
  return { balances, pending, imported, month: overview.overall, outside: overview.outside, elapsed: overview.elapsed, income, week, recent, owed, setup, safe, leaks };
}

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** HOME-1: is this month on track, what needs a look, and what's coming up (decision 0015). */
export default function Home() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { data, reload } = useLedger(
    loadHome,
    {
      balances: [] as AccountBalance[],
      pending: 0,
      imported: true,
      month: null as BudgetLine | null,
      outside: 0,
      elapsed: 0,
      income: 0,
      week: { days: [] as string[], items: [] as DueItem[] },
      recent: [] as TransactionRow[],
      owed: null as OwedSummary | null,
      setup: null as SetupState | null,
      safe: null as SafeToSpend | null,
      leaks: null as LeakData | null,
    },
    'home',
  );
  const me = useMe();
  const { refreshing, onRefresh, error } = usePullToRefresh(reload);

  useFocusEffect(
    useCallback(() => {
      const catchUp = () => {
        if (catchUpDue()) void onRefresh();
      };
      catchUp();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') catchUp();
      });
      return () => subscription.remove();
    }, [onRefresh]),
  );

  const smsReady = !isSmsReaderAvailable || (hasSmsPermission() && data.imported);
  const now = new Date();
  const flagged = data.balances.filter((b) => gapIsDue(b)).length;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingTop: insets.top + 20 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} progressViewOffset={insets.top} />}
      >
        <View style={styles.between}>
          <View style={styles.headerText}>
            <Text style={styles.date}>
              {DAYS[now.getDay()]}, {now.getDate()} {MONTHS[now.getMonth()]}
            </Text>
            <Text style={styles.hello} numberOfLines={1}>
              {greeting(now)}
              {me?.name ? `, ${displayName(me).split(' ')[0]}` : ''}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Profile and settings" hitSlop={8} onPress={() => router.push('/settings')}>
            <Avatar me={me} />
          </Pressable>
        </View>

        {!smsReady && (
          <Pressable accessibilityRole="button" style={styles.callout} onPress={() => router.push('/capture')}>
            <Text style={styles.calloutTitle}>Read your bank SMS</Text>
            <Text style={styles.calloutText}>
              Money Plant can fill your ledger from your bank's SMS, whichever bank it is. The text stays on this phone.
            </Text>
          </Pressable>
        )}

        {data.month && <MonthCard line={data.month} outside={data.outside} income={data.income} elapsed={data.elapsed} />}

        <Shortcuts pending={data.pending} />

        {data.safe && data.safe.accounts.length > 0 && <SafeCard safe={data.safe} />}

        {data.setup && <SetupCard state={data.setup} onChange={reload} />}

        {flagged > 0 && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/accounts')} style={({ pressed }) => [styles.notice, pressed && styles.pressed]}>
            <Feather name="alert-circle" size={20} color={colors.warning} />
            <Text style={[styles.rowTitle, styles.grow]}>
              {flagged === 1 ? '1 account is' : `${flagged} accounts are`} off from the bank
            </Text>
            <Feather name="chevron-right" size={20} color={colors.muted} />
          </Pressable>
        )}

        {data.leaks && <WorthALook data={data.leaks} />}

        {data.week.days.length > 0 && <ComingUp items={data.week.items} />}

        {data.recent.length > 0 && (
          <View>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>Recent</Text>
              <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/activity')}>
                <Text style={styles.sectionLink}>See all</Text>
              </Pressable>
            </View>
            {data.recent.map((row) => (
              <TransactionItem key={row.tx.id} row={row} showTime />
            ))}
          </View>
        )}

        {data.owed && (data.owed.owedToMe > 0 || data.owed.iOwe > 0 || data.owed.toAnswer > 0) && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/people')} style={({ pressed }) => [styles.notice, pressed && styles.pressed]}>
            <Feather name="users" size={18} color={colors.muted} />
            <Text style={[styles.owedText, styles.grow]} numberOfLines={2}>
              {[
                data.owed.owedToMe > 0 ? `Owed to you ${formatSummary(data.owed.owedToMe)}` : null,
                data.owed.iOwe > 0 ? `You owe ${formatSummary(data.owed.iOwe)}` : null,
                data.owed.toAnswer > 0 ? `${data.owed.toAnswer} to answer` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        )}

        {error && <ErrorText>{error}</ErrorText>}
        <OfflineNote />
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Quick add"
        onPress={() => router.push('/quick-add')}
        style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
      >
        <Feather name="plus" size={26} color={colors.onInk} />
      </Pressable>
    </View>
  );
}

/**
 * HOME-1 and BUD-1, on the money card. With budgets: what's left of the total
 * budget (the sum of the category budgets), with a tick at an even pace.
 * Without: what was spent. Money in counts income categories only, so
 * transfers and repayments never inflate it.
 */
function MonthCard({ line, outside, income, elapsed }: { line: BudgetLine; outside: number; income: number; elapsed: number }) {
  const colors = useColors();
  const styles = useStyles();
  const status = line.pace?.status ?? 'ok';
  const monthName = formatMonth(currentMonth()).split(' ')[0];
  const today = new Date();
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1;
  const budgeted = line.limit !== null;
  const left = budgeted ? line.limit! - line.spent : 0;
  const pill = status === 'over' ? 'Over budget' : status === 'pace' ? 'Spending fast' : 'On track';
  const note = !budgeted
    ? 'Tap to set budgets on the categories you want to track.'
    : status === 'over'
      ? `Over by ${formatSummary(line.spent - line.limit!)}`
      : status === 'pace'
        ? `On pace for ${formatSummary(line.pace!.projected)}`
        : null;
  const outsideNote = budgeted && outside > 0 ? `${formatSummary(outside)} spent outside your budgets` : null;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/budgets')} style={({ pressed }) => pressed && styles.pressed}>
      <MoneyCard>
        <View style={styles.between}>
          <Text style={styles.heroLabel}>{budgeted ? `Left to spend in ${monthName}` : `Spent in ${monthName}`}</Text>
          {budgeted && <Text style={[styles.pill, status === 'ok' ? styles.pillOk : styles.pillWarn]}>{pill}</Text>}
        </View>
        <View style={styles.heroLine}>
          <Text style={[styles.heroValue, left < 0 && { color: colors.heroDanger }]} numberOfLines={1} adjustsFontSizeToFit>
            {formatSummary(budgeted ? left : line.spent)}
          </Text>
          {budgeted && <Text style={styles.heroOf}>of {formatSummary(line.limit!)}</Text>}
        </View>
        {budgeted && <ProgressBar value={line.spent / line.limit!} status={status} marker={elapsed} onHero />}
        <View style={styles.stats}>
          {budgeted && <Stat label="Spent" value={formatSummary(line.spent)} />}
          <Stat label="Money in" value={formatSummary(income)} color={income > 0 ? colors.heroAccent : undefined} />
          <Stat label="Days left" value={String(daysLeft)} />
        </View>
        {(note || outsideNote) && <Text style={styles.heroNote}>{[note, outsideNote].filter(Boolean).join(' · ')}</Text>}
      </MoneyCard>
    </Pressable>
  );
}

/** HOME-5 (decision 0059): up to three findings from the last 30 days; nothing at all when there are none. */
function WorthALook({ data }: { data: LeakData }) {
  const styles = useStyles();
  const shown = homeLeaks(data.leaks, dateKey(new Date()));
  if (shown.length === 0) return null;
  return (
    <View>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>Worth a look</Text>
        {data.leaks.length > shown.length && (
          <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/worth-a-look')}>
            <Text style={styles.sectionLink}>All {data.leaks.length}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.leaks}>
        {shown.map((leak) => (
          <LeakNote key={leak.key} leak={leak} data={data} />
        ))}
      </View>
    </View>
  );
}

/** HOME-6 (decision 0059): what is safe to spend until the next income day. */
function SafeCard({ safe }: { safe: SafeToSpend }) {
  const colors = useColors();
  const styles = useStyles();
  const f = safe.forecast;
  const until = new Date(`${safe.until}T12:00:00`);
  const label = `${DAYS[until.getDay()]!.slice(0, 3)}, ${until.getDate()} ${MONTHS[until.getMonth()]!.slice(0, 3)}`;
  const days = daysUntil(safe);
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/safe-to-spend')} style={({ pressed }) => [styles.safe, pressed && styles.pressed]}>
      <View style={styles.between}>
        <Text style={styles.meta}>Safe to spend until {label}</Text>
        <Feather name="chevron-right" size={18} color={colors.muted} />
      </View>
      <View style={styles.between}>
        <View style={styles.grow}>
          <Text style={[styles.safeValue, f.shortOn && { color: colors.danger }]} numberOfLines={1} adjustsFontSizeToFit>
            {formatSummary(f.safe)}
          </Text>
          <Text style={[styles.meta, f.shortOn && { color: colors.danger }]}>
            {f.shortOn
              ? `Runs short from ${new Date(`${f.shortOn}T12:00:00`).getDate()} ${MONTHS[new Date(`${f.shortOn}T12:00:00`).getMonth()]!.slice(0, 3)}`
              : `About ${formatSummary(f.perDay)} a day for ${days} ${days === 1 ? 'day' : 'days'}`}
          </Text>
        </View>
        <View style={styles.safeChart}>
          <LineChart series={[{ values: f.days.map((d) => d.balance as number), color: f.shortOn ? colors.danger : colors.primary, thickness: 2 }]} height={40} label="Money day by day until the income day" />
        </View>
      </View>
    </Pressable>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, color ? { color } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

type FeatherName = React.ComponentProps<typeof Feather>['name'];

/** HOME-1: the four things a user starts from Home. Scan & pay needs the Android UPI hand-off. */
function Shortcuts({ pending }: { pending: number }) {
  const colors = useColors();
  const styles = useStyles();
  // Adding an entry is the floating + on every tab, so it isn't repeated here.
  const items: { icon: FeatherName; label: string; href: '/pay' | '/review' | '/split'; count?: number }[] = [
    ...(Platform.OS === 'android' ? [{ icon: 'maximize' as const, label: 'Scan & pay', href: '/pay' as const }] : []),
    { icon: 'check-square', label: 'Review', href: '/review', count: pending },
    { icon: 'users' as const, label: 'Split', href: '/split' as const },
  ];
  return (
    <View style={styles.shortcuts}>
      {items.map((item) => {
        const waiting = (item.count ?? 0) > 0;
        return (
          <Pressable
            key={item.href}
            accessibilityRole="button"
            accessibilityLabel={waiting ? `${item.label}, ${item.count} waiting` : item.label}
            onPress={() => router.push(item.href)}
            style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]}
          >
            <View style={[styles.shortcutIcon, waiting && styles.shortcutWaiting]}>
              <Feather name={item.icon} size={22} color={waiting ? colors.warning : colors.text} />
            </View>
            {waiting && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{item.count! > 99 ? '99+' : item.count}</Text>
              </View>
            )}
            <Text style={styles.shortcutLabel} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** HOME-1: bills, EMIs and IOUs due in the next 7 days, as small cards to scroll sideways. */
function ComingUp({ items }: { items: DueItem[] }) {
  const colors = useColors();
  const styles = useStyles();
  const now = new Date();
  return (
    <View>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>Coming up</Text>
        <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/recurring')}>
          <Text style={styles.sectionLink}>All</Text>
        </Pressable>
      </View>
      {items.length === 0 ? (
        <Text style={styles.meta}>Nothing due this week.</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dueCards} style={styles.dueScroll}>
          {items.map((item) => {
            const label = dueDayLabel(item, now);
            const soon = dueSoon(item, now);
            return (
              <Pressable
                key={item.href}
                accessibilityRole="button"
                onPress={() => router.push(item.href)}
                style={({ pressed }) => [styles.dueCard, pressed && styles.pressed]}
              >
                <Text style={[styles.dueWhen, soon && { color: colors.warning }]}>{label}</Text>
                <Text style={styles.dueTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={[styles.dueAmount, item.incoming && { color: colors.primary }]}>{formatAmount(item.amount, item.currency)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { paddingHorizontal: 16, paddingBottom: 112, gap: 20 },
  date: { fontSize: 13, color: colors.muted },
  hello: { fontSize: 24, fontWeight: '700', color: colors.text, marginTop: 2, letterSpacing: -0.3 },
  callout: { padding: 16, borderRadius: radius.lg, backgroundColor: colors.warningSurface, gap: 4 },
  calloutTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  calloutText: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
  // A long name is cut with "..." instead of pushing the avatar off the screen.
  headerText: { flex: 1, minWidth: 0 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  heroLabel: { flexShrink: 1, fontSize: 13, fontWeight: '500', color: colors.heroMuted },
  heroLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  heroValue: { flexShrink: 1, fontSize: 40, fontWeight: '700', color: colors.heroText, letterSpacing: -1, ...figures },
  heroOf: { fontSize: 14, color: colors.heroMuted, ...figures },
  heroNote: { fontSize: 13, color: colors.heroMuted, lineHeight: 19 },
  pill: { fontSize: 12, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  pillOk: { color: colors.heroAccent, backgroundColor: colors.heroPill },
  pillWarn: { color: colors.heroWarning, backgroundColor: 'rgba(240,163,94,0.16)' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, gap: 2 },
  statLabel: { fontSize: 12, color: colors.heroMuted },
  statValue: { fontSize: 16, fontWeight: '600', color: colors.heroText, ...figures },
  shortcuts: { flexDirection: 'row', justifyContent: 'space-around' },
  shortcut: { flex: 1, alignItems: 'center', gap: 6 },
  shortcutIcon: {
    width: 52,
    height: 52,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutWaiting: { borderColor: colors.warningSurface, backgroundColor: colors.warningSurface },
  shortcutLabel: { fontSize: 12, fontWeight: '500', color: colors.text },
  badge: {
    position: 'absolute',
    top: -4,
    left: '50%',
    marginLeft: 14,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    backgroundColor: colors.warning,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 11, fontWeight: '700', color: colors.onInk, ...figures },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  grow: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  meta: { fontSize: 13, color: colors.muted },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  sectionLink: { fontSize: 13, fontWeight: '600', color: colors.primary },
  // The cards run to the screen's edges while scrolling.
  dueScroll: { marginHorizontal: -16 },
  dueCards: { gap: 10, paddingHorizontal: 16 },
  dueCard: {
    width: 140,
    padding: 12,
    gap: 4,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  dueWhen: { fontSize: 12, fontWeight: '600', color: colors.muted },
  dueTitle: { fontSize: 14, fontWeight: '500', color: colors.text },
  dueAmount: { fontSize: 16, fontWeight: '700', color: colors.text, ...figures },
  owedText: { fontSize: 14, color: colors.text },
  safe: { padding: 16, gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.surface },
  safeValue: { fontSize: 26, fontWeight: '700', color: colors.text, letterSpacing: -0.5, ...figures },
  safeChart: { width: 110 },
  leaks: { gap: 10 },
  pressed: { opacity: 0.85 },
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 20,
    width: 56,
    height: 56,
    borderRadius: 20,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  fabPressed: { opacity: 0.85 },
}));
