import { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ACCOUNT_TYPE_LABELS, formatMoney, type AccountType } from '@money-plant/core';
import { OfflineNote } from '@/components/offline-note';
import { Button, Card, SectionTitle, figures, makeStyles, useColors } from '@/components/ui';
import { isOffline } from '@/lib/errors';
import { onLedgerChange } from '@/lib/events';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { signOut } from '@/lib/session';
import { syncNow } from '@/lib/sync';

/**
 * A holding home screen until the tabs move over from v1: the user's
 * accounts with their balances, synced with their other phones (ACC-3).
 */
export default function Home() {
  const colors = useColors();
  const styles = useStyles();
  const [rows, setRows] = useState<AccountBalance[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const load = useCallback(() => {
    listAccountBalances().then(setRows, () => {});
  }, []);

  const sync = useCallback(async () => {
    try {
      await syncNow();
      setSyncError(null);
    } catch (e) {
      // Offline is shown by the offline note and retried by itself; only other failures need a word here.
      setSyncError(isOffline(e) ? null : "Couldn't sync. Changes stay on this phone and go up next time.");
    }
    load();
  }, [load]);

  useEffect(() => {
    load();
    void sync();
    return onLedgerChange(load);
  }, [load, sync]);

  async function refresh() {
    setRefreshing(true);
    await sync();
    setRefreshing(false);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <FlatList
        data={rows}
        keyExtractor={(b) => b.account.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
        ListHeaderComponent={
          <View>
            <Text style={styles.title}>Money Plant</Text>
            <SectionTitle>Accounts</SectionTitle>
            <OfflineNote />
            {syncError && <Text style={styles.note}>{syncError}</Text>}
          </View>
        }
        ListEmptyComponent={<Text style={styles.note}>No accounts yet. Add your bank account, cash or a card to start.</Text>}
        renderItem={({ item: { account: item, balance } }) => (
          <Card style={styles.card}>
            <View style={styles.row}>
              <View style={styles.grow}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.detail}>
                  {[ACCOUNT_TYPE_LABELS[item.type as AccountType] ?? item.type, item.institution, item.last4 ? `••${item.last4}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Text style={[styles.amount, figures]}>{formatMoney(balance, item.currency)}</Text>
            </View>
          </Card>
        )}
        ListFooterComponent={
          <View style={styles.actions}>
            <Button title="Add entry" onPress={() => router.push('/quick-add')} />
            <Button title="Add account" variant="secondary" onPress={() => router.push('/add-account')} />
            <Button title="Activity" variant="secondary" onPress={() => router.push('/activity')} />
            <Button title="Categories" variant="secondary" onPress={() => router.push('/categories')} />
            <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
          </View>
        }
      />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: 16, paddingBottom: 48, gap: 8 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginTop: 8 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20, marginVertical: 8 },
  card: { paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  detail: { fontSize: 13, color: colors.muted },
  amount: { fontSize: 16, fontWeight: '600', color: colors.text },
  actions: { marginTop: 16, gap: 12 },
}));
