import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, useMe } from '@/components/avatar';
import { OfflineNote } from '@/components/offline-note';
import { TransactionItem } from '@/components/transaction-item';
import { Button, SectionTitle, makeStyles, useColors } from '@/components/ui';
import { onLedgerChange } from '@/lib/events';
import { countPending, listTransactions, type TransactionRow } from '@/lib/ledger';
import { captureQuestions } from '@/lib/senders';
import { useSync } from '@/lib/use-sync';

/** How far back Home looks for the latest entries. */
const RECENT_DAYS = 30;
const RECENT_COUNT = 5;

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * HOME-1, a first version: a quick way to add an entry, what needs a look in
 * Review, and the latest entries. The month's budget and the week ahead join
 * as budgets and recurring payments move over from v1. The avatar opens Settings.
 */
export default function Home() {
  const colors = useColors();
  const styles = useStyles();
  const [recent, setRecent] = useState<TransactionRow[]>([]);
  const [waiting, setWaiting] = useState(0);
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
  }, []);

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

        <Button title="Add entry" onPress={() => router.push('/quick-add')} />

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

      </ScrollView>
    </SafeAreaView>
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
  review: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.warningSurface },
  reviewText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  pressed: { opacity: 0.7 },
}));
