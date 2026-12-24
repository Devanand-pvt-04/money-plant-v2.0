import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { ACCOUNT_TYPE_LABELS, DEFAULT_CURRENCY, LIABILITY_TYPES, currencyInfo, paise, parseMoney, type AccountType, type CurrencyCode } from '@money-plant/core';
import type { LocalAccountType } from '@money-plant/db-schema';
import { CurrencyPicker, currencyLabel } from '@/components/currency-picker';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, radius, useColors, makeStyles } from '@/components/ui';
import { listAccountTypes } from '@/lib/account-types';
import { FOREIGN_CAPABLE_TYPES, createAccount } from '@/lib/accounts';
import { homeCurrency } from '@/lib/home-currency';
import { syncNow } from '@/lib/sync';
import { useLedger } from '@/lib/use-ledger';

/**
 * Everyday accounts, which take any currency (ACC-12), then deposits and
 * investments, which are in rupees (decision 0017), then the user's own
 * types (ACC-6), which work like a manual account in any currency.
 */
const TYPES: readonly AccountType[] = ['bank', 'cash', 'wallet', 'credit_card', 'loan', 'fd', 'rd', 'savings_scheme', 'mutual_fund', 'stock', 'nps'];

/** A built-in type, or one of the user's own (ACC-6). */
type Choice = { type: AccountType; custom: LocalAccountType | null };

export default function AddAccount() {
  const colors = useColors();
  const styles = useStyles();
  const { data: customTypes } = useLedger(listAccountTypes, [] as LocalAccountType[], 'add-account');
  const [choice, setChoice] = useState<Choice>({ type: 'bank', custom: null });
  const type = choice.type;
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [last4, setLast4] = useState('');
  const [balance, setBalance] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(() => homeCurrency());
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const liability = choice.custom ? choice.custom.class === 'liability' : LIABILITY_TYPES.has(type);
  // An FD or RD's balance comes from its terms (NW-2), asked for next; so do a savings scheme's (NW-6).
  const scheme = type === 'savings_scheme';
  const deposit = type === 'fd' || type === 'rd' || scheme;
  const canPickCurrency = FOREIGN_CAPABLE_TYPES.has(type);
  const accountCurrency = canPickCurrency ? currency : DEFAULT_CURRENCY;
  const symbol = currencyInfo(accountCurrency).symbol.trim();

  async function save() {
    const parsed = parseMoney(balance.trim() === '' || (deposit && !scheme) ? '0' : balance, accountCurrency);
    if (parsed === null) return setError('Enter the balance as a number, for example 12,500.50');
    if (last4 !== '' && !/^\d{4}$/.test(last4)) return setError('Last 4 digits must be exactly 4 numbers');
    const amount = paise(parsed);

    setSaving(true);
    setError(null);
    let id: string;
    try {
      id = await createAccount({
        type,
        accountTypeId: choice.custom?.id ?? null,
        name: name.trim(),
        institution: institution.trim() || null,
        last4: last4 || null,
        // Balances are signed: money owed on a card, loan or liability type is stored as negative.
        openingBalance: liability ? paise(-Math.abs(amount)) : amount,
        currency: accountCurrency,
      });
    } catch {
      setSaving(false);
      return setError("Couldn't save the account on this phone. Try again.");
    }
    // Saved on the phone; sync in the background and go back right away.
    syncNow().catch(() => {});
    if (deposit) router.replace(`/deposit?account=${id}`);
    else router.back();
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.label}>Type</Text>
      <Chips>
        {TYPES.map((option) => (
          <Chip key={option} label={ACCOUNT_TYPE_LABELS[option]} selected={!choice.custom && option === type} onPress={() => setChoice({ type: option, custom: null })} />
        ))}
        {customTypes.map((custom) => (
          <Chip key={custom.id} label={custom.name} selected={choice.custom?.id === custom.id} onPress={() => setChoice({ type: 'custom', custom })} />
        ))}
        <Chip label="+ New type" selected={false} onPress={() => router.push('/account-types')} />
      </Chips>

      {canPickCurrency && (
        <>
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
        </>
      )}
      <Field label="Name" value={name} onChangeText={setName} placeholder="Salary account" maxLength={80} />
      <Field label="Bank or provider (optional)" value={institution} onChangeText={setInstitution} placeholder="Your bank" />
      <Field label="Last 4 digits (optional)" value={last4} onChangeText={setLast4} keyboardType="number-pad" maxLength={4} placeholder="1234" />
      {scheme ? (
        <>
          <Field label={`Balance today (${symbol})`} value={balance} onChangeText={setBalance} keyboardType="decimal-pad" placeholder="0" />
          <Text style={styles.hint}>
            For PPF, EPF or Sukanya Samriddhi, the balance in your passbook. Leave it at 0 for NSC or KVP. Next, pick the scheme and its rate.
          </Text>
        </>
      ) : deposit ? (
        <Text style={styles.hint}>Next, add the amount, rate and dates. The balance and interest are worked out from them.</Text>
      ) : (
        <Field
          label={liability ? `Amount you owe now (${symbol})` : `Current balance (${symbol})`}
          value={balance}
          onChangeText={setBalance}
          keyboardType="decimal-pad"
          placeholder="0"
        />
      )}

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
        <Button title={deposit ? 'Next' : 'Save'} onPress={() => void save()} loading={saving} disabled={name.trim() === ''} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  label: { fontSize: 14, color: colors.muted, marginBottom: 6 },
  hint: { fontSize: 14, color: colors.muted, lineHeight: 20, marginTop: 16 },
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
