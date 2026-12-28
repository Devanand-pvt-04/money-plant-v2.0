import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { scoreWord } from '@money-plant/core';
import { figures, makeStyles, radius, useColors } from '@/components/ui';
import { loadCheckup, type CheckupView } from '@/lib/checkup';
import { useLedger } from '@/lib/use-ledger';

/** NW-8 (decision 0064): one line on the Money tab with the score and what to fix first. */
export function CheckupTile() {
  const colors = useColors();
  const styles = useStyles();
  const { data } = useLedger<CheckupView | null>(() => loadCheckup(), null, 'checkup-tile');
  if (!data) return null;
  const { score, fixFirst } = data.checkup;
  const line = score === null ? 'See how your money is set up' : fixFirst ? `Fix first: ${fixFirst.title}` : 'Every aim met';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Money check-up" onPress={() => router.push('/checkup')} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <View style={styles.icon}>
        <Feather name="activity" size={16} color={colors.text} />
      </View>
      <View style={styles.grow}>
        <Text style={styles.name} numberOfLines={1}>
          Money check-up
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {line}
        </Text>
      </View>
      {score !== null && (
        <Text style={styles.score}>
          {score} <Text style={styles.meta}>{scoreWord(score)}</Text>
        </Text>
      )}
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  tile: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  pressed: { opacity: 0.7 },
  icon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 14, fontWeight: '600', color: colors.text },
  meta: { fontSize: 12, fontWeight: '400', color: colors.muted },
  score: { fontSize: 16, fontWeight: '600', color: colors.text, ...figures },
}));
