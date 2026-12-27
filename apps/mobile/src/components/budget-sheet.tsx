import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { currencyInfo, formatMoney, paise, parseMoney, REVIEW_STEP, suggestionStep, type MonthKey, type Paise } from '@money-plant/core';
import { formatHome, formatMonth, formatSummary } from './format';
import { currentMonth } from '@/lib/budgets';
import { homeCurrency } from '@/lib/home-currency';
import { Sheet } from './sheet';
import { Button, ErrorText, radius, useColors, makeStyles } from './ui';

/** Budgets are in the home currency (decision 0017). */
const plain = (amount: Paise) => formatMoney(amount, homeCurrency(), { symbol: false }).replace(/\.0+$/, '');

/** "₹500" or "$10": how far suggested budgets round up in the home currency. */
export function roundingText(): string {
  const home = homeCurrency();
  return formatHome(suggestionStep(home), home);
}

/** Decision 0044: what month review suggestions round to: ₹100, or a fifth of the first-run step in another currency. */
export function reviewRoundingText(): string {
  const home = homeCurrency();
  return formatHome(home === 'INR' ? REVIEW_STEP : Math.max(1, suggestionStep(home) / 5), home);
}

/** Decision 0062: when a changed every-month budget starts, in words for each choice. */
export interface StartChoice {
  /** "Next month, January" and what it means for this month. */
  nextLabel: string;
  nextNote: string;
  /** "Now, from December" and what it means for this month. */
  nowLabel: string;
  nowNote: string;
}

/**
 * Decision 0062: the start choice for changing an every-month budget that
 * would otherwise start at `changesFrom`, or undefined when the change applies
 * this month anyway (a new budget, or one first set this month). `current` is
 * this month's budget, when known; `own` says it is this month's own amount.
 */
export function startChoiceFor(changesFrom: MonthKey, current?: { limit: Paise; own: boolean }): StartChoice | undefined {
  const now = currentMonth();
  if (changesFrom <= now) return undefined;
  const name = (m: MonthKey) => formatMonth(m).split(' ')[0]!;
  return {
    nextLabel: `Next month, ${name(changesFrom)}`,
    nextNote: current ? `${name(now)} stays at ${formatSummary(current.limit)}.` : `${name(now)} keeps its budget.`,
    nowLabel: `Now, from ${name(now)}`,
    nowNote: current?.own ? `${name(now)}'s own ${formatSummary(current.limit)} is replaced too.` : `${name(now)}'s budget changes too.`,
  };
}

/**
 * BUD-1: asks for one budget amount. `onSave` gets the amount, or null from
 * the remove action, which is shown only when `removeLabel` is given. With
 * `startChoice` it also asks whether the change starts next month (the
 * default, decision 0058) or now; `onSave`'s `now` says which (decision 0062).
 */
export function BudgetSheet(props: {
  visible: boolean;
  title: string;
  note?: string;
  value: Paise | null;
  removeLabel?: string;
  /** The most it takes, and the Save button's label (decision 0056). */
  max?: Paise;
  saveLabel?: string;
  startChoice?: StartChoice;
  onSave: (limit: Paise | null, now: boolean) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(false);

  useEffect(() => {
    if (!props.visible) return;
    setText(props.value === null ? '' : plain(props.value));
    setError(null);
    setNow(false);
  }, [props.visible, props.value]);

  function save() {
    const amount = parseMoney(text, homeCurrency());
    if (amount === null || amount <= 0) return setError('Enter an amount above zero');
    if (props.max !== undefined && amount > props.max) return setError(`At most ${formatHome(props.max, homeCurrency())}`);
    props.onSave(paise(amount), now);
  }

  return (
    <Sheet visible={props.visible} onClose={props.onClose} title={props.title}>
      {props.note && <Text style={styles.note}>{props.note}</Text>}
      <View style={styles.amount}>
        <Text style={styles.rupee}>{currencyInfo(homeCurrency()).symbol.trim()}</Text>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="5,000"
          placeholderTextColor={colors.placeholder}
          keyboardType="decimal-pad"
          autoFocus
          accessibilityLabel="Budget amount"
          style={styles.input}
          onSubmitEditing={save}
        />
      </View>
      {error && <ErrorText>{error}</ErrorText>}
      {props.startChoice && (
        <View accessibilityRole="radiogroup" accessibilityLabel="Starts" style={styles.starts}>
          <Text style={styles.startsTitle}>Starts</Text>
          {([false, true] as const).map((choice) => {
            const selected = now === choice;
            const c = props.startChoice!;
            return (
              <Pressable
                key={String(choice)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => setNow(choice)}
                style={[styles.start, selected && styles.startOn]}
              >
                <View style={[styles.dot, selected && styles.dotOn]}>{selected && <View style={styles.dotFill} />}</View>
                <View style={styles.grow}>
                  <Text style={styles.startLabel}>{choice ? c.nowLabel : c.nextLabel}</Text>
                  <Text style={styles.startNote}>{choice ? c.nowNote : c.nextNote}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
      <Button title={props.saveLabel ?? 'Save'} onPress={save} disabled={text.trim() === ''} />
      {props.removeLabel && (
        <Pressable accessibilityRole="button" onPress={() => props.onSave(null, now)} style={styles.remove} hitSlop={4}>
          <Text style={styles.removeText}>{props.removeLabel}</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

const useStyles = makeStyles((colors) => ({
  note: { fontSize: 14, color: colors.muted, marginHorizontal: 4 },
  amount: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 64, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.subtle },
  rupee: { fontSize: 28, fontWeight: '600', color: colors.muted },
  input: { flex: 1, fontSize: 28, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'], paddingVertical: 8 },
  remove: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: 15, fontWeight: '600', color: colors.danger },
  starts: { gap: 8 },
  startsTitle: { fontSize: 14, fontWeight: '600', color: colors.text, marginHorizontal: 4 },
  start: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  startOn: { borderColor: colors.primary, backgroundColor: colors.subtle },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  dotOn: { borderColor: colors.primary },
  dotFill: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  grow: { flex: 1 },
  startLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
  startNote: { fontSize: 13, color: colors.muted, marginTop: 2 },
}));
