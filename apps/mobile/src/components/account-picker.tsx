import type { ComponentProps } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { formatMoney, type AccountType } from '@money-plant/core';
import type { AccountBalance } from '@/lib/ledger';
import { Sheet } from './sheet';
import { figures, makeStyles, useColors } from './ui';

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
 * such as "Someone else paid" (decision 0040).
 */
export function AccountPicker(props: {
  visible: boolean;
  title: string;
  accounts: readonly AccountBalance[];
  exclude?: readonly string[];
  lead?: { icon: ComponentProps<typeof Feather>['name']; label: string; meta: string; onPress: () => void };
  onPick: (account: AccountBalance) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const shown = props.accounts.filter((b) => !props.exclude?.includes(b.account.id));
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
            <Feather name={accountIcon(item.account.type)} size={18} color={colors.muted} />
            <Text style={styles.name} numberOfLines={1}>
              {accountLabel(item.account)}
            </Text>
            <Text style={[styles.balance, figures]}>{formatMoney(item.balance, item.account.currency)}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No other accounts yet.</Text>}
      />
      <View style={styles.gap} />
    </Sheet>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 8, borderRadius: 12 },
  pressed: { backgroundColor: colors.pressed },
  name: { flex: 1, fontSize: 15, color: colors.text },
  balance: { fontSize: 14, color: colors.muted },
  leadText: { flex: 1 },
  meta: { fontSize: 12, color: colors.muted, marginTop: 2 },
  empty: { fontSize: 14, color: colors.muted, padding: 8 },
  gap: { height: 8 },
}));
