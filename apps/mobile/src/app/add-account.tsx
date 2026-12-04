import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { ACCOUNT_TYPE_LABELS, DEFAULT_CURRENCY, LIABILITY_TYPES, currencyInfo, paise, parseMoney, type AccountType, type CurrencyCode } from '@money-plant/core';
import { CurrencyPicker, currencyLabel } from '@/components/currency-picker';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, radius, useColors, makeStyles } from '@/components/ui';
import { createAccount } from '@/lib/accounts';
import { syncNow } from '@/lib/sync';

/**
 * Everyday accounts, which all take any currency (ACC-12). Deposits,
 * investments and the user's own types (ACC-6) join with their own screens.
 */
const TYPES: readonly AccountType[] = ['bank', 'cash', 'wallet', 'credit_card', 'loan'];

export default function AddAccount() {
  const colors = useColors();
  const styles = useStyles();
  const [type, setType] = useState<AccountType>('bank');
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [last4, setLast4] = useState('');
  const [balance, setBalance] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(DEFAULT_CURRENCY);
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const liability = LIABILITY_TYPES.has(type);
  const symbol = currencyInfo(currency).symbol.trim();

  async function save() {
    const parsed = parseMoney(balance.trim() === '' ? '0' : balance, currency);
    if (parsed === null) return setError('Enter the balance as a number, for example 12,500.50');
    if (last4 !== '' && !/^\d{4}$/.test(last4)) return setError('Last 4 digits must be exactly 4 numbers');
    const amount = paise(parsed);

    setSaving(true);
    setError(null);
    try {
      await createAccount({
        type,
        name: name.trim(),
        institution: institution.trim() || null,
        last4: last4 || null,
        // Balances are signed: money owed on a card or loan is stored as negative.
        openingBalance: liability ? paise(-Math.abs(amount)) : amount,
        currency,
      });
    } catch {
      setSaving(false);
      return setError("Couldn't save the account on this phone. Try again.");
    }
    // Saved on the phone; sync in the background and go back right away.
    syncNow().catch(() => {});
    router.back();
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.label}>Type</Text>
      <Chips>
        {TYPES.map((option) => (
          <Chip key={option} label={ACCOUNT_TYPE_LABELS[option]} selected={option === type} onPress={() => setType(option)} />
        ))}
      </Chips>

      <Text style={styles.fieldLabel}>Currency</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Currency: ${currencyLabel(currency)}`}
        onPress={() => setPickingCurrency(true)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Text style={styles.rowText}>{currencyLabel(currency)}</Text>
        <Feather name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      <Field label="Name" value={name} onChangeText={setName} placeholder="Salary account" maxLength={80} />
      <Field label="Bank or provider (optional)" value={institution} onChangeText={setInstitution} placeholder="Your bank" />
      <Field label="Last 4 digits (optional)" value={last4} onChangeText={setLast4} keyboardType="number-pad" maxLength={4} placeholder="1234" />
      <Field
        label={liability ? `Amount you owe now (${symbol})` : `Current balance (${symbol})`}
        value={balance}
        onChangeText={setBalance}
        keyboardType="decimal-pad"
        placeholder="0"
      />

      {error && <ErrorText>{error}</ErrorText>}
      <CurrencyPicker
        visible={pickingCurrency}
        title="Account currency"
        selected={currency}
        onClose={() => setPickingCurrency(false)}
        onPick={(code) => {
          setCurrency(code);
          setPickingCurrency(false);
        }}
      />
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} disabled={name.trim() === ''} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  label: { fontSize: 14, color: colors.muted, marginBottom: 6 },
  actions: { marginTop: 24 },
  fieldLabel: { fontSize: 13, color: colors.muted, marginBottom: 6, marginTop: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowText: { flex: 1, fontSize: 15, color: colors.text },
  pressed: { backgroundColor: colors.pressed },
}));
