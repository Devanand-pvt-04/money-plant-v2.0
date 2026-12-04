import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { OfflineNote } from '@/components/offline-note';
import { TransactionItem } from '@/components/transaction-item';
import { Button, SectionTitle, makeStyles, useColors } from '@/components/ui';
import { onLedgerChange } from '@/lib/events';
import { listTransactions, type TransactionRow } from '@/lib/ledger';
import { signOut } from '@/lib/session';
import { useSync } from '@/lib/use-sync';

/** How far back Home looks for the latest entries. */
const RECENT_DAYS = 30;
const RECENT_COUNT = 5;

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * HOME-1, a first version: a quick way to add an entry and the latest ones.
 * The month's budget, what needs a look and the week ahead join as budgets,
 * capture and recurring payments move over from v1. Sign out sits here until
 * Settings does.
 */
export default function Home() {
  const colors = useColors();
  const styles = useStyles();
  const [recent, setRecent] = useState<TransactionRow[]>([]);
  const { sync, refresh, refreshing, syncError } = useSync();

  const load = useCallback(() => {
    const now = new Date();
    const from = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
    // A minute ahead, so an entry saved just now is in range.
    const to = new Date(now.getTime() + 60_000);
    listTransactions({ from: from.toISOString(), to: to.toISOString() }).then((rows) => setRecent(rows.slice(0, RECENT_COUNT)), () => {});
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
        <Text style={styles.title}>{greeting(new Date())}</Text>
        <OfflineNote />
        {syncError && <Text style={styles.note}>{syncError}</Text>}

        <Button title="Add entry" onPress={() => router.push('/quick-add')} />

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

        <Pressable accessibilityRole="button" onPress={() => void signOut()} style={({ pressed }) => [styles.signOut, pressed && styles.pressed]}>
          <Feather name="log-out" size={16} color={colors.muted} />
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 48, gap: 12 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginTop: 8 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'center', marginTop: 32, padding: 12, borderRadius: 12 },
  pressed: { backgroundColor: colors.pressed },
  signOutText: { fontSize: 14, color: colors.muted },
}));
