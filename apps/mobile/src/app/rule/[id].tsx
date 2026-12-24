import { useEffect, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { formatMoney, paise, parseMoney, type CurrencyCode, type Paise } from '@money-plant/core';
import { normaliseMerchant, type PatternMatch, type Rule, type RuleMatch } from '@money-plant/categoriser';
import { FormScroll } from '@/components/keyboard';
import { CategoryPicker } from '@/components/category-picker';
import { Button, Chip, Chips, ErrorText, Field, makeStyles } from '@/components/ui';
import { categoryNames, listCategories, recategoriseHistory, type CategoryNode } from '@/lib/categories';
import { homeCurrency } from '@/lib/home-currency';
import { listAccountBalances } from '@/lib/ledger';
import { deleteRule, getRule, updateRule } from '@/lib/rules-store';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const money = (amount: Paise | undefined, currency: CurrencyCode) =>
  amount === undefined ? '' : formatMoney(amount, currency, { symbol: false }).replace(/\.0+$/, '');
const hour = (minute: number) => String(Math.floor(minute / 60));

/** CAT-7: edit, pause or delete one rule or pattern. */
export default function RuleDetail() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [rule, setRule] = useState<Rule | null>(null);
  const [category, setCategory] = useState<{ id: string; name: string } | null>(null);
  const [tree, setTree] = useState<CategoryNode[]>([]);
  /** A pattern's amounts are in its account's currency; a rule's in the home currency. */
  const [currency, setCurrency] = useState<CurrencyCode>(homeCurrency());
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [days, setDays] = useState<number[]>([]);
  const [autoConfirm, setAutoConfirm] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getRule(id), categoryNames(), listCategories(), listAccountBalances()]).then(([loaded, names, all, balances]) => {
      if (!loaded) return;
      const { match } = loaded;
      const account = match.kind === 'pattern' && match.accountId ? balances.find((b) => b.account.id === match.accountId) : undefined;
      const unit = account?.account.currency ?? homeCurrency();
      setRule(loaded);
      setCurrency(unit);
      setCategory({ id: loaded.categoryId, name: names.get(loaded.categoryId) ?? 'Deleted category' });
      // Money out takes spending categories; money in, or either, any category. Never Uncategorised.
      setTree(all.filter((c) => !c.system && (match.direction !== 'debit' || c.flow !== 'income')));
      setAutoConfirm(loaded.autoConfirm);
      setNote(loaded.note ?? '');
      setMin(money(match.minAmount, unit));
      setMax(money(match.maxAmount, unit));
      if (match.kind === 'rule') setText(match.vpa ?? match.merchant ?? match.keyword ?? '');
      else {
        setFrom(hour(match.startMinute));
        setTo(hour(match.endMinute));
        setDays(match.weekdays);
      }
    });
  }, [id]);

  if (!rule || !category) return null;
  const { match } = rule;
  const usesKeyword = match.kind === 'rule' && match.keyword !== undefined;

  function amount(value: string): Paise | undefined | null {
    if (value.trim() === '') return undefined;
    const parsed = parseMoney(value, currency);
    return parsed !== null && parsed >= 0 ? paise(parsed) : null;
  }

  async function save() {
    const minAmount = amount(min);
    const maxAmount = amount(max);
    if (minAmount === null || maxAmount === null) return setError('Amounts must be numbers');
    let next: RuleMatch | PatternMatch;
    if (match.kind === 'rule') {
      const value = text.trim().toLowerCase();
      if (!value) return setError('Enter a merchant name or UPI ID');
      next = {
        kind: 'rule',
        direction: match.direction,
        ...(value.includes('@') ? { vpa: value } : usesKeyword ? { keyword: normaliseMerchant(value) } : { merchant: normaliseMerchant(value) }),
        ...(minAmount !== undefined ? { minAmount } : {}),
        ...(maxAmount !== undefined ? { maxAmount } : {}),
      };
    } else {
      const start = Number(from);
      const end = Number(to);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 24 || start >= end) {
        return setError('Hours go from 0 to 24, and the start must be before the end');
      }
      if (minAmount === undefined || maxAmount === undefined || minAmount > maxAmount) return setError('Enter the lowest and highest amount');
      if (days.length === 0) return setError('Pick at least one day');
      next = { ...match, minAmount, maxAmount, startMinute: start * 60, endMinute: end * 60, weekdays: [...days].sort() };
    }
    await updateRule(id, { match: next, categoryId: category!.id, autoConfirm, note });
    await recategoriseHistory({ uncategorisedOnly: match.kind === 'pattern' });
    router.back();
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      {match.kind === 'rule' ? (
        <Field
          label={usesKeyword ? 'Merchant name contains' : 'Merchant name or UPI ID'}
          value={text}
          onChangeText={setText}
          autoCapitalize="none"
        />
      ) : (
        <>
          <Text style={styles.label}>Days</Text>
          <Chips>
            {DAYS.map((d, i) => (
              <Chip key={d} label={d} selected={days.includes(i)} onPress={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])} />
            ))}
          </Chips>
          <View style={styles.pair}>
            <View style={styles.half}>
              <Field label="From hour (0 to 23)" value={from} onChangeText={setFrom} keyboardType="number-pad" />
            </View>
            <View style={styles.half}>
              <Field label="To hour (1 to 24)" value={to} onChangeText={setTo} keyboardType="number-pad" />
            </View>
          </View>
        </>
      )}
      <View style={styles.pair}>
        <View style={styles.half}>
          <Field label={match.kind === 'rule' ? 'Lowest amount (optional)' : 'Lowest amount'} value={min} onChangeText={setMin} keyboardType="decimal-pad" />
        </View>
        <View style={styles.half}>
          <Field label={match.kind === 'rule' ? 'Highest amount (optional)' : 'Highest amount'} value={max} onChangeText={setMax} keyboardType="decimal-pad" />
        </View>
      </View>

      <Text style={styles.label}>Category</Text>
      <Button title={category.name} variant="secondary" onPress={() => setPicking(true)} />
      <Field label="Note for matching entries (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="Office lunch" />
      <Text style={styles.meta}>Added to new entries this categorises, unless they already have a note.</Text>
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Confirm matches without asking</Text>
        <Switch value={autoConfirm} onValueChange={setAutoConfirm} />
      </View>
      <Text style={styles.meta}>
        Kept {rule.hits} {rule.hits === 1 ? 'time' : 'times'}, changed {rule.misses} {rule.misses === 1 ? 'time' : 'times'}.
      </Text>
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={save} />
        <Button
          title={rule.status === 'paused' ? 'Resume' : 'Pause'}
          variant="secondary"
          onPress={() => updateRule(id, { status: rule.status === 'paused' ? 'active' : 'paused' }).then(() => router.back())}
        />
        <Button
          title="Delete"
          variant="secondary"
          onPress={() =>
            Alert.alert('Delete this rule?', 'Entries it already categorised keep their category.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => deleteRule(id).then(() => router.back()) },
            ])
          }
        />
      </View>
      <CategoryPicker
        visible={picking}
        categories={tree}
        onPick={(node) => {
          setCategory({ id: node.id, name: node.name });
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 4 },
  label: { fontSize: 14, color: colors.muted, marginBottom: 6, marginTop: 16 },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  switchLabel: { fontSize: 15, color: colors.text, flex: 1 },
  meta: { fontSize: 13, color: colors.muted, marginTop: 8 },
  actions: { marginTop: 24, gap: 12 },
}));
