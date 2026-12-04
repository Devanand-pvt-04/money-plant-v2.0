import { useCallback, useEffect, useState } from 'react';
import { Pressable, SectionList, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { formatDay } from '@/components/format';
import { OfflineNote } from '@/components/offline-note';
import { TransactionItem } from '@/components/transaction-item';
import { makeStyles, useColors } from '@/components/ui';
import { onLedgerChange } from '@/lib/events';
import { listTransactions, type TransactionRow } from '@/lib/ledger';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The first moment of a month in the phone's time zone, `offset` months from `base`. */
function monthStart(base: Date, offset = 0): Date {
  return new Date(base.getFullYear(), base.getMonth() + offset, 1);
}

/** Groups entries, already newest first, by their day. */
function byDay(rows: readonly TransactionRow[]): { title: string; data: TransactionRow[] }[] {
  const sections: { title: string; data: TransactionRow[] }[] = [];
  for (const row of rows) {
    const title = formatDay(row.tx.occurredAt);
    const last = sections[sections.length - 1];
    if (last?.title === title) last.data.push(row);
    else sections.push({ title, data: [row] });
  }
  return sections;
}

/**
 * HOME-2: every entry of one month, newest first and grouped by day, with
 * the month picked by arrows. Only that month is read from the database.
 * Filters, search and the month's totals come over from v1 next.
 */
export default function Activity() {
  const colors = useColors();
  const styles = useStyles();
  const [month, setMonth] = useState(() => monthStart(new Date()));
  const [rows, setRows] = useState<TransactionRow[]>([]);
  const isCurrent = month.getTime() === monthStart(new Date()).getTime();

  const load = useCallback(() => {
    listTransactions({ from: month.toISOString(), to: monthStart(month, 1).toISOString() }).then(setRows, () => {});
  }, [month]);

  useEffect(() => {
    load();
    return onLedgerChange(load);
  }, [load]);

  return (
    <SectionList
      sections={byDay(rows)}
      keyExtractor={(row) => row.tx.id}
      contentContainerStyle={styles.list}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View>
          <View style={styles.monthRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth((m) => monthStart(m, -1))} style={styles.arrow}>
              <Feather name="chevron-left" size={22} color={colors.text} />
            </Pressable>
            <Text style={styles.month} accessibilityRole="header">
              {MONTH_NAMES[month.getMonth()]} {month.getFullYear()}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              accessibilityState={{ disabled: isCurrent }}
              disabled={isCurrent}
              hitSlop={8}
              onPress={() => setMonth((m) => monthStart(m, 1))}
              style={[styles.arrow, isCurrent && styles.off]}
            >
              <Feather name="chevron-right" size={22} color={colors.text} />
            </Pressable>
          </View>
          <OfflineNote />
        </View>
      }
      renderSectionHeader={({ section }) => <Text style={styles.day}>{section.title}</Text>}
      renderItem={({ item }) => <TransactionItem row={item} showTime />}
      ListEmptyComponent={<Text style={styles.empty}>No entries this month.</Text>}
    />
  );
}

const useStyles = makeStyles((colors) => ({
  list: { paddingHorizontal: 16, paddingBottom: 48, backgroundColor: colors.background, flexGrow: 1 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 8 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.3 },
  month: { fontSize: 17, fontWeight: '600', color: colors.text },
  day: { fontSize: 13, fontWeight: '600', color: colors.muted, marginTop: 16, marginBottom: 4 },
  empty: { fontSize: 14, color: colors.muted, marginTop: 24, textAlign: 'center' },
}));
