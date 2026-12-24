import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { dismissKey, type Leak } from '@money-plant/core';
import { ExplainCard } from './explain-card';
import { TransactionItem } from './transaction-item';
import { radius, makeStyles, useColors } from './ui';
import { dismissLeak } from '@/lib/leak-dismissed';
import { leakText, type LeakData } from '@/lib/leaks';

/** Kinds whose payee may be cryptic, where "What is this?" (AI-3) can name it. */
const NAMEABLE = new Set<Leak['kind']>(['twice', 'new_currency', 'big_first']);

/**
 * HOME-5 (decision 0059): one "Worth a look" note. Compact on Home and in the
 * month review; in full on its own screen, with the entries it points at and,
 * for a cryptic payee, "What is this?" (AI-3), which with AI off or failing
 * simply leaves the payee as the bank wrote it. On Home the notes are rows of
 * one card (`grouped`, decision 0060).
 */
export function LeakNote({ leak, data, full, grouped, first }: { leak: Leak; data: LeakData; full?: boolean; grouped?: boolean; first?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const text = leakText(leak);
  const rows = leak.entryIds.flatMap((id) => (data.rows.has(id) ? [data.rows.get(id)!] : []));

  async function fine() {
    setBusy(true);
    setError(null);
    try {
      await dismissLeak(dismissKey(leak));
    } catch {
      setError('Couldn’t save that. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={grouped ? [styles.grouped, !first && styles.divided] : styles.note}>
      <Pressable
        accessibilityRole="button"
        disabled={full}
        onPress={() => router.push('/worth-a-look')}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Feather name="eye" size={18} color={colors.warning} />
        <View style={styles.grow}>
          <Text style={styles.title}>{text.title}</Text>
          <Text style={styles.body}>{text.body}</Text>
        </View>
      </Pressable>
      {full && rows.slice(0, 6).map((row) => <TransactionItem key={row.tx.id} row={row} showTime />)}
      {full && rows.length > 6 && <Text style={styles.body}>And {rows.length - 6} more.</Text>}
      {full && NAMEABLE.has(leak.kind) && rows[0] && <ExplainCard tx={rows[0].tx} />}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void fine()} hitSlop={8} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={styles.actionText}>This is fine</Text>
        </Pressable>
        {!full && rows[0] && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(rows.length === 1 ? `/transaction/${rows[0]!.tx.id}` : '/worth-a-look')}
            hitSlop={8}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <Text style={styles.actionText}>{rows.length === 1 ? 'Open entry' : `See ${rows.length} entries`}</Text>
          </Pressable>
        )}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  /** A row in one card with the others, on Home (decision 0060). */
  grouped: { padding: 14, gap: 8 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  note: { padding: 14, gap: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  head: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  grow: { flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: '600', color: colors.text },
  body: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
  actions: { flexDirection: 'row', gap: 20, paddingLeft: 30 },
  action: { minHeight: 32, justifyContent: 'center' },
  actionText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  error: { fontSize: 13, color: colors.danger },
  pressed: { opacity: 0.85 },
}));
