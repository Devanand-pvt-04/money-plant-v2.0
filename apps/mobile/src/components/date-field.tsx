import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { dateKey, type DateKey } from '@money-plant/core';
import { openPicker } from './date-picker';
import { formatDate } from './format';
import { radius, makeStyles, useColors } from './ui';

/** A date key at noon, so a time zone shift never moves it to another day. */
const fromKey = (key: DateKey) => new Date(`${key}T12:00:00`);

/** NAV-2: a calendar date such as a due date, picked with the phone's date picker. */
export function DateField(props: { label: string; value: DateKey; onChange: (key: DateKey) => void; min?: DateKey; max?: DateKey; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  const styles = useStyles();
  const { label, value, onChange, min, max } = props;
  const shown = formatDate(`${value}T12:00:00`);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${shown}`}
      onPress={() => openPicker(fromKey(value), false, (d) => onChange(dateKey(d)), { min: min ? fromKey(min) : undefined, max: max ? fromKey(max) : undefined })}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, props.style]}
    >
      <Feather name="calendar" size={18} color={colors.muted} />
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value}>{shown}</Text>
      </View>
    </Pressable>
  );
}

/**
 * A date that may be left unset, such as one end of a filter's range. The
 * placeholder says what an unset date means; the cross clears it.
 */
export function OptionalDateField(props: {
  label: string;
  value: DateKey | null;
  onChange: (key: DateKey | null) => void;
  placeholder: string;
  min?: DateKey;
  max?: DateKey;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { label, value, onChange, min, max } = props;
  const shown = value ? formatDate(`${value}T12:00:00`) : props.placeholder;
  const start = value ?? max ?? dateKey(new Date());
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${shown}`}
      onPress={() => openPicker(fromKey(start), false, (d) => onChange(dateKey(d)), { min: min ? fromKey(min) : undefined, max: max ? fromKey(max) : undefined })}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, props.style]}
    >
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.value, !value && styles.unset]} numberOfLines={1}>
          {shown}
        </Text>
      </View>
      {value && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label.toLowerCase()}`} hitSlop={8} onPress={() => onChange(null)}>
          <Feather name="x" size={18} color={colors.muted} />
        </Pressable>
      )}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.pressed },
  text: { flex: 1, minWidth: 0 },
  label: { fontSize: 12, color: colors.muted },
  value: { fontSize: 15, fontWeight: '500', color: colors.text, marginTop: 2 },
  unset: { color: colors.placeholder },
}));
