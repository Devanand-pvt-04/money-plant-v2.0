import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import { itemTitle, statusText, type ItemView } from '@/lib/shared';
import { formatAmount, formatDate } from './format';
import { figures, makeStyles, useColors } from './ui';

/** One shared item in a list: what it is, where it stands on this side, and its amount (decision 0026). */
export function ItemRow({ view, first }: { view: ItemView; first: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const done = view.status === 'linked' || view.status === 'declined';
  const attention = view.status === 'needs_answer' || view.status === 'needs_link';
  const declined = view.status === 'declined';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/item/${view.id}`)}
      style={({ pressed }) => [styles.row, !first && styles.divided, pressed && styles.pressed]}
    >
      <View style={styles.grow}>
        <Text style={[styles.name, declined && styles.settled]} numberOfLines={1}>
          {view.reason ?? itemTitle(view)}
        </Text>
        <Text style={[styles.meta, attention && { color: colors.warning }, declined && { color: colors.danger }]} numberOfLines={2}>
          {[view.reason ? itemTitle(view) : null, formatDate(`${view.occurredOn}T12:00:00`), done && !view.settledOutside && !view.fromBefore ? null : statusText(view)]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <Text style={[styles.amount, declined && styles.settled, !declined && { color: view.flow === 'to_them' ? colors.primary : colors.danger }]}>
        {`${view.flow === 'to_them' ? '+' : '−'}${formatAmount(view.amount, view.currency)}`}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 12 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  pressed: { backgroundColor: colors.pressed },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '500', color: colors.text },
  meta: { fontSize: 13, color: colors.muted, marginTop: 2 },
  settled: { color: colors.muted, fontWeight: '400' },
  amount: { fontSize: 15, fontWeight: '600', color: colors.text, ...figures },
}));
