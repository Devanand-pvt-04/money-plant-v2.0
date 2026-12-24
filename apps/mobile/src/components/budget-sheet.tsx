import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { currencyInfo, formatMoney, paise, parseMoney, REVIEW_STEP, suggestionStep, type Paise } from '@money-plant/core';
import { formatHome } from './format';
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

/**
 * BUD-1: asks for one budget amount. `onSave` gets the amount, or null from
 * the remove action, which is shown only when `removeLabel` is given.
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
  onSave: (limit: Paise | null) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!props.visible) return;
    setText(props.value === null ? '' : plain(props.value));
    setError(null);
  }, [props.visible, props.value]);

  function save() {
    const amount = parseMoney(text, homeCurrency());
    if (amount === null || amount <= 0) return setError('Enter an amount above zero');
    if (props.max !== undefined && amount > props.max) return setError(`At most ${formatHome(props.max, homeCurrency())}`);
    props.onSave(paise(amount));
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
      <Button title={props.saveLabel ?? 'Save'} onPress={save} disabled={text.trim() === ''} />
      {props.removeLabel && (
        <Pressable accessibilityRole="button" onPress={() => props.onSave(null)} style={styles.remove} hitSlop={4}>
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
}));
