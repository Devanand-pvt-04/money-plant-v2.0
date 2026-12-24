import { useEffect, useState, type ComponentProps } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { ACCOUNT_TYPE_LABELS, LIABILITY_TYPES, currencyInfo, formatMoney, paise, parseMoney, type AccountType } from '@money-plant/core';
import { createAccount } from '@/lib/accounts';
import { toError } from '@/lib/errors';
import { homeCurrency } from '@/lib/home-currency';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { syncNow } from '@/lib/sync';
import { Sheet } from './sheet';
import { Button, ErrorText, figures, makeStyles, radius, useColors } from './ui';

/** The kinds of account "New account" in a picker offers; Add account has the rest. */
const QUICK_TYPES: readonly AccountType[] = ['bank', 'cash', 'wallet', 'credit_card'];

export function accountIcon(type: AccountType): ComponentProps<typeof Feather>['name'] {
  if (type === 'cash') return 'dollar-sign';
  if (type === 'wallet') return 'smartphone';
  if (type === 'credit_card') return 'credit-card';
  if (type === 'bank') return 'briefcase';
  return 'layers';
}

/** "Salary account ••1234". */
export function accountLabel(account: { name: string; last4: string | null }): string {
  return account.last4 && !account.name.includes(account.last4) ? `${account.name} ••${account.last4}` : account.name;
}

/**
 * NAV-2: pick one of the user's accounts, with balances. `exclude` hides one,
 * such as a transfer's other side. `lead` is a choice above the accounts,
 * such as "Someone else paid" (decision 0040). "New account" at the bottom
 * adds one without leaving the screen and picks it, unless `canCreate` is
 * false (a filter, say).
 */
export function AccountPicker(props: {
  visible: boolean;
  title: string;
  accounts: readonly AccountBalance[];
  exclude?: readonly string[];
  lead?: { icon: ComponentProps<typeof Feather>['name']; label: string; meta: string; onPress: () => void };
  onPick: (account: AccountBalance) => void;
  onClose: () => void;
  canCreate?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!props.visible) setCreating(false);
  }, [props.visible]);
  const shown = props.accounts.filter((b) => !props.exclude?.includes(b.account.id));
  if (creating) {
    return (
      <Sheet visible={props.visible} onClose={props.onClose} title="New account">
        <NewAccount
          onCancel={() => setCreating(false)}
          onCreated={async (id) => {
            const made = (await listAccountBalances()).find((b) => b.account.id === id);
            if (made) props.onPick(made);
          }}
        />
      </Sheet>
    );
  }
  return (
    <Sheet visible={props.visible} onClose={props.onClose} title={props.title}>
      {props.lead && (
        <Pressable accessibilityRole="button" onPress={props.lead.onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
          <Feather name={props.lead.icon} size={18} color={colors.primary} />
          <View style={styles.leadText}>
            <Text style={styles.name}>{props.lead.label}</Text>
            <Text style={styles.meta}>{props.lead.meta}</Text>
          </View>
          <Feather name="chevron-right" size={18} color={colors.muted} />
        </Pressable>
      )}
      <FlatList
        data={shown}
        keyExtractor={(b) => b.account.id}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accountLabel(item.account)}
            onPress={() => props.onPick(item)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View style={styles.icon}>
              <Feather name={accountIcon(item.account.type)} size={16} color={colors.secondary} />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.name} numberOfLines={1}>
                {accountLabel(item.account)}
              </Text>
              <Text style={styles.meta}>{item.typeLabel}</Text>
            </View>
            <Text style={[styles.balance, figures, item.balance < 0 && styles.owed]}>{formatMoney(item.balance, item.account.currency)}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No other accounts yet.</Text>}
      />
      {props.canCreate !== false && (
        <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={({ pressed }) => [styles.create, pressed && styles.pressed]}>
          <Feather name="plus" size={18} color={colors.primary} />
          <Text style={styles.createText}>New account</Text>
        </Pressable>
      )}
      <View style={styles.gap} />
    </Sheet>
  );
}

/** A bank, cash, wallet or card account in the home currency, from inside a picker (ACC-12: Add account offers other currencies). */
function NewAccount(props: { onCancel: () => void; onCreated: (id: string) => Promise<void> }) {
  const colors = useColors();
  const styles = useStyles();
  const [type, setType] = useState<AccountType>('bank');
  const [name, setName] = useState('');
  const [balance, setBalance] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liability = LIABILITY_TYPES.has(type);
  const currency = homeCurrency();
  const symbol = currencyInfo(currency).symbol.trim();

  async function save() {
    const parsed = parseMoney(balance.trim() === '' ? '0' : balance, currency);
    if (parsed === null) return setError('Enter the balance as a number, for example 12,500.50');
    const amount = paise(parsed);
    setSaving(true);
    setError(null);
    try {
      const id = await createAccount({
        type,
        name: name.trim(),
        institution: null,
        last4: null,
        openingBalance: liability ? paise(-Math.abs(amount)) : amount,
        currency,
      });
      syncNow().catch(() => {});
      await props.onCreated(id);
    } catch (e) {
      setSaving(false);
      setError(toError(e).message);
    }
  }

  return (
    <View style={styles.form}>
      <View style={styles.types}>
        {QUICK_TYPES.map((t) => (
          <Pressable
            key={t}
            accessibilityRole="radio"
            accessibilityState={{ selected: t === type }}
            onPress={() => setType(t)}
            style={[styles.type, t === type && styles.typeOn]}
          >
            <Feather name={accountIcon(t)} size={16} color={t === type ? colors.text : colors.muted} />
            <Text style={[styles.typeText, t === type && styles.typeTextOn]}>{ACCOUNT_TYPE_LABELS[t]}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Name, like SBI savings"
        placeholderTextColor={colors.placeholder}
        accessibilityLabel="Name"
        style={styles.input}
        maxLength={80}
        autoFocus
      />
      <TextInput
        value={balance}
        onChangeText={setBalance}
        placeholder={liability ? `Amount you owe now (${symbol})` : `Balance now (${symbol}), optional`}
        placeholderTextColor={colors.placeholder}
        accessibilityLabel={liability ? 'Amount you owe now' : 'Balance now'}
        style={styles.input}
        keyboardType="decimal-pad"
      />
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Add account" onPress={() => void save()} disabled={!name.trim()} loading={saving} />
        <Button title="Back" variant="secondary" onPress={props.onCancel} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 8, borderRadius: 12 },
  pressed: { backgroundColor: colors.pressed },
  icon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '500', color: colors.text },
  balance: { fontSize: 14, fontWeight: '600', color: colors.text },
  owed: { color: colors.danger },
  create: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 50,
    marginTop: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
  },
  createText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  form: { gap: 10 },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  type: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  typeOn: { borderColor: colors.ink, backgroundColor: colors.subtle },
  typeText: { fontSize: 14, color: colors.muted },
  typeTextOn: { color: colors.text, fontWeight: '600' },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  actions: { gap: 10, marginTop: 6 },
  leadText: { flex: 1 },
  meta: { fontSize: 12, color: colors.muted, marginTop: 2 },
  empty: { fontSize: 14, color: colors.muted, padding: 8 },
  gap: { height: 8 },
}));
