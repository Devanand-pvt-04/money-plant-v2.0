import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { currencyInfo, paise, parseMoney } from '@money-plant/core';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, makeStyles } from '@/components/ui';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { addManualEntry } from '@/lib/entries';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { syncNow } from '@/lib/sync';

type Direction = 'debit' | 'credit';

/**
 * CAP-7: a spend or money in, typed by hand. A first, plain version: the
 * keypad, date picker, transfers and smart defaults come over from v1 next.
 * Spending offers the spending and not-spending categories; money in offers
 * income.
 */
export default function QuickAdd() {
  const styles = useStyles();
  const [direction, setDirection] = useState<Direction>('debit');
  const [amount, setAmount] = useState('');
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([listAccountBalances(), listCategories()]).then(([a, c]) => {
      setAccounts(a);
      setAccountId(a[0]?.account.id ?? null);
      setCategories(c.flatMap((root) => [root, ...root.children]));
    }, () => {});
  }, []);

  const account = accounts.find((b) => b.account.id === accountId)?.account ?? null;
  const shown = categories.filter((c) => (direction === 'credit' ? c.flow === 'income' : c.flow !== 'income'));
  const symbol = account ? currencyInfo(account.currency).symbol.trim() : '';

  function pickDirection(next: Direction) {
    setDirection(next);
    setCategoryId(null);
  }

  async function save() {
    if (!account) return setError('Add an account first');
    if (!categoryId) return setError('Pick a category');
    const parsed = parseMoney(amount, account.currency);
    if (parsed === null || parsed <= 0) return setError('Enter the amount as a number above zero, for example 250 or 1,299.50');
    setSaving(true);
    setError(null);
    try {
      await addManualEntry({ direction, amount: paise(parsed), accountId: account.id, categoryId, counterparty: payee, note });
    } catch (e) {
      setSaving(false);
      return setError(e instanceof Error ? e.message : "Couldn't save the entry on this phone. Try again.");
    }
    // Saved on the phone; sync in the background and go back right away.
    syncNow().catch(() => {});
    router.back();
  }

  if (accounts.length === 0) {
    return (
      <FormScroll contentContainerStyle={styles.container}>
        <Text style={styles.note}>Add an account first, then entries go into it.</Text>
      </FormScroll>
    );
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Chips>
        <Chip label="Spent" selected={direction === 'debit'} onPress={() => pickDirection('debit')} />
        <Chip label="Received" selected={direction === 'credit'} onPress={() => pickDirection('credit')} />
      </Chips>
      <Field label={`Amount (${symbol})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" autoFocus />

      <Text style={styles.label}>{direction === 'debit' ? 'Paid from' : 'Into'}</Text>
      <Chips>
        {accounts.map((b) => (
          <Chip key={b.account.id} label={b.account.name} selected={b.account.id === accountId} onPress={() => setAccountId(b.account.id)} />
        ))}
      </Chips>

      <Text style={styles.label}>Category</Text>
      <Chips>
        {shown.map((c) => (
          <Chip key={c.id} label={c.name} selected={c.id === categoryId} onPress={() => setCategoryId(c.id)} />
        ))}
      </Chips>

      <Field label={direction === 'debit' ? 'Paid to (optional)' : 'From (optional)'} value={payee} onChangeText={setPayee} maxLength={80} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={200} />

      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} disabled={amount.trim() === ''} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  label: { fontSize: 13, color: colors.muted, marginBottom: 6, marginTop: 16 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  actions: { marginTop: 24 },
}));
