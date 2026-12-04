import { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ACCOUNT_TYPE_LABELS, formatMoney, type AccountType } from '@money-plant/core';
import { OfflineNote } from '@/components/offline-note';
import { Button, Card, figures, makeStyles, useColors } from '@/components/ui';
import { onLedgerChange } from '@/lib/events';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { useSync } from '@/lib/use-sync';

/**
 * NAV-1: the user's accounts with their balances, synced with their other
 * phones (ACC-3). Net worth, investments and recurring payments join as they
 * move over from v1.
 */
export default function Accounts() {
  const colors = useColors();
  const styles = useStyles();
  const [rows, setRows] = useState<AccountBalance[]>([]);
  const { refresh, refreshing, syncError } = useSync();

  const load = useCallback(() => {
    listAccountBalances().then(setRows, () => {});
  }, []);

  useEffect(() => {
    load();
    return onLedgerChange(load);
  }, [load]);

  return (
    <FlatList
      data={rows}
      keyExtractor={(b) => b.account.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
      ListHeaderComponent={
        <View>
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
          <Button title="Add account" variant="secondary" onPress={() => router.push('/add-account')} />
        </View>
      }
    />
  );
}

const useStyles = makeStyles((colors) => ({
  list: { padding: 16, paddingBottom: 48, gap: 8 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20, marginVertical: 8 },
  card: { paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  detail: { fontSize: 13, color: colors.muted },
  amount: { fontSize: 16, fontWeight: '600', color: colors.text },
  actions: { marginTop: 16, gap: 12 },
}));
