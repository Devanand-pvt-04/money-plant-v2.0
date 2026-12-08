import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, useMe } from '@/components/avatar';
import { formatAmount, formatSummary } from '@/components/format';
import { OfflineNote } from '@/components/offline-note';
import { SetupCard } from '@/components/setup-card';
import { TransactionItem } from '@/components/transaction-item';
import { Button, SectionTitle, figures, makeStyles, radius, useColors } from '@/components/ui';
import { onLedgerChange } from '@/lib/events';
import { countPending, listTransactions, type TransactionRow } from '@/lib/ledger';
import { captureQuestions } from '@/lib/senders';
import { setupState, type SetupState } from '@/lib/setup';
import { owedSummary, type OwedSummary } from '@/lib/shared';
import { useSync } from '@/lib/use-sync';
import { dueDayLabel, dueSoon, weekAhead, type DueItem } from '@/lib/week';

/** How far back Home looks for the latest entries. */
const RECENT_DAYS = 30;
const RECENT_COUNT = 5;

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * HOME-1, a first version: a quick way to add an entry (and, on Android, to
 * scan and pay: PAY-1), what needs a look in
 * Review, the optional setup steps (ACC-10), what is due this week, the latest
 * entries, and what is owed with people. The month's budget joins as budgets
 * move over from v1. The avatar opens Settings.
 */
export default function Home() {
  const colors = useColors();
  const styles = useStyles();
  const [recent, setRecent] = useState<TransactionRow[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [owed, setOwed] = useState<OwedSummary | null>(null);
  const [week, setWeek] = useState<DueItem[] | null>(null);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const { sync, refresh, refreshing, syncError } = useSync();
  const me = useMe();

  const load = useCallback(() => {
    const now = new Date();
    const from = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
    // A minute ahead, so an entry saved just now is in range.
    const to = new Date(now.getTime() + 60_000);
    listTransactions({ from: from.toISOString(), to: to.toISOString() }).then((rows) => setRecent(rows.slice(0, RECENT_COUNT)), () => {});
    // LED-6: entries waiting for a look, and senders waiting for their account.
    Promise.all([countPending(), captureQuestions()]).then(([pending, questions]) => setWaiting(pending + questions.senders.length), () => {});
    owedSummary().then(setOwed, () => {});
    weekAhead().then((w) => setWeek(w.items), () => {});
  }, []);

  const loadSetup = useCallback(() => {
    setupState().then(setSetup, () => setSetup(null));
  }, []);

  // A setup step can be done elsewhere (a budget, an invite) or in Android
  // settings (payment alerts), so the card is checked again on coming back.
  useFocusEffect(
    useCallback(() => {
      loadSetup();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') loadSetup();
      });
      return () => subscription.remove();
    }, [loadSetup]),
  );

  useEffect(() => {
    load();
    // Opening the app brings in what changed on the user's other phones.
    void sync();
    return onLedgerChange(load);
  }, [load, sync]);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
      >
        <View style={styles.header}>
          <Text style={styles.title}>{greeting(new Date())}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" hitSlop={8} onPress={() => router.push('/settings')}>
            <Avatar me={me} />
          </Pressable>
        </View>
        <OfflineNote />
        {syncError && <Text style={styles.note}>{syncError}</Text>}

        <View style={styles.actions}>
          <View style={styles.action}>
            <Button title="Add entry" onPress={() => router.push('/quick-add')} />
          </View>
          {Platform.OS === 'android' && (
            <View style={styles.action}>
              <Button title="Scan & pay" variant="secondary" onPress={() => router.push('/pay')} />
            </View>
          )}
        </View>

        {waiting > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Review, ${waiting} waiting`}
            onPress={() => router.push('/review')}
            style={({ pressed }) => [styles.review, pressed && styles.pressed]}
          >
            <Feather name="check-square" size={20} color={colors.warning} />
            <Text style={styles.reviewText}>
              {waiting} {waiting === 1 ? 'thing needs' : 'things need'} a look
            </Text>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        )}

        {setup && <SetupCard state={setup} onChange={loadSetup} />}
        {week && <ComingUp items={week} />}

        <View style={styles.sectionRow}>
          <SectionTitle>Latest</SectionTitle>
          {recent.length > 0 && (
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/activity')}>
              <Text style={styles.link}>See all</Text>
            </Pressable>
          )}
        </View>
        {recent.length === 0 ? (
          <Text style={styles.note}>Nothing in the last {RECENT_DAYS} days. Entries you add show here.</Text>
        ) : (
          recent.map((row) => <TransactionItem key={row.tx.id} row={row} />)
        )}

        {owed && (owed.owedToMe > 0 || owed.iOwe > 0 || owed.toAnswer > 0) && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/people')} style={({ pressed }) => [styles.owed, pressed && styles.pressed]}>
            <Feather name="users" size={18} color={colors.muted} />
            <Text style={styles.owedText} numberOfLines={2}>
              {[
                owed.owedToMe > 0 ? `Owed to you ${formatSummary(owed.owedToMe)}` : null,
                owed.iOwe > 0 ? `You owe ${formatSummary(owed.iOwe)}` : null,
                owed.toAnswer > 0 ? `${owed.toAnswer} to answer` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}

/** HOME-1: bills, EMIs and card bills due in the next 7 days, as small cards to scroll sideways. */
function ComingUp({ items }: { items: DueItem[] }) {
  const colors = useColors();
  const styles = useStyles();
  const now = new Date();
  return (
    <View>
      <View style={styles.sectionRow}>
        <SectionTitle>Coming up</SectionTitle>
        <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/recurring')}>
          <Text style={styles.link}>All</Text>
        </Pressable>
      </View>
      {items.length === 0 ? (
        <Text style={styles.note}>Nothing due this week.</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dueCards} style={styles.dueScroll}>
          {items.map((item) => (
            <Pressable
              key={item.href}
              accessibilityRole="button"
              onPress={() => router.push(item.href)}
              style={({ pressed }) => [styles.dueCard, pressed && styles.pressed]}
            >
              <Text style={[styles.dueWhen, dueSoon(item, now) && styles.dueSoon]}>{dueDayLabel(item, now)}</Text>
              <Text style={styles.dueTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={[styles.dueAmount, item.incoming && styles.incoming]}>{formatAmount(item.amount, item.currency)}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 48, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1 },
  review: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.warningSurface },
  reviewText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  owed: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  owedText: { flex: 1, fontSize: 14, color: colors.text },
  pressed: { opacity: 0.7 },
  // The cards run to the screen's edges while scrolling.
  dueScroll: { marginHorizontal: -16, marginTop: 8 },
  dueCards: { gap: 10, paddingHorizontal: 16 },
  dueCard: { width: 140, padding: 12, gap: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  dueWhen: { fontSize: 12, fontWeight: '600', color: colors.muted },
  dueSoon: { color: colors.warning },
  dueTitle: { fontSize: 14, fontWeight: '500', color: colors.text },
  dueAmount: { fontSize: 16, fontWeight: '700', color: colors.text, ...figures },
  incoming: { color: colors.primary },
}));
