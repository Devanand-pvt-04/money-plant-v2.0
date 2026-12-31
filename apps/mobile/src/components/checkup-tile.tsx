import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { STEP_ORDER } from '@money-plant/core';
import { figures, makeStyles, radius, useColors } from '@/components/ui';
import { loadCheckup, type CheckupView } from '@/lib/checkup';
import { STEP_GOALS, stepGap } from '@/lib/checkup-words';
import { useLedger } from '@/lib/use-ledger';

/** NW-8 (decision 0065): one line on the Money tab with the step the user is on and its gap. */
export function CheckupTile() {
  const colors = useColors();
  const styles = useStyles();
  const { data } = useLedger<CheckupView | null>(() => loadCheckup(), null, 'checkup-tile');
  if (!data) return null;
  const step = data.checkup.now;
  const line = step ? `${STEP_GOALS[step]}: ${stepGap(step, data.checkup)}` : 'Every step done';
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
      {step && (
        <Text style={styles.score}>
          {STEP_ORDER.indexOf(step) + 1}
          <Text style={styles.meta}> of {STEP_ORDER.length}</Text>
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
