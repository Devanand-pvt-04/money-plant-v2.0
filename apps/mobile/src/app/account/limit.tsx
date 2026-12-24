import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { currencyInfo, formatMoney, paise, parseMoney } from '@money-plant/core';
import type { LocalAccount } from '@money-plant/db-schema';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles } from '@/components/ui';
import { getAccount } from '@/lib/accounts';
import { setCreditLimit } from '@/lib/cards';

/**
 * LED-12 (decision 0024): a credit card's limit, typed once from the card
 * app. With it, the available limit in each card SMS says what the card
 * really owes. `suggest` and `from` come from a balance check that looks like
 * a limit change.
 */
export default function CreditLimit() {
  const styles = useStyles();
  const { id, suggest, from } = useLocalSearchParams<{ id: string; suggest?: string; from?: string }>();
  const [account, setAccount] = useState<LocalAccount | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAccount(id).then((found) => {
      if (!found) return;
      setAccount(found);
      const start = suggest !== undefined && /^\d+$/.test(suggest) ? Number(suggest) : found.creditLimitPaise;
      if (start !== null) setText(formatMoney(start, found.currency, { symbol: false }).replace(/,/g, ''));
    }, () => {});
  }, [id, suggest]);

  if (!account) return <View style={styles.container} />;

  async function save(clear = false) {
    if (!account) return;
    const parsed = clear ? null : parseMoney(text.trim(), account.currency);
    if (!clear && (parsed === null || parsed <= 0)) return setError('Enter the limit as a number, for example 60,000');
    setSaving(true);
    try {
      await setCreditLimit(account.id, clear ? null : paise(parsed!), from);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.body}>
        Enter the total credit limit your card app shows. Card SMS print the limit you have left, so with this the app knows what the card really owes and can
        tell when a spend was missed.
      </Text>
      <Field label={`Credit limit (${currencyInfo(account.currency).symbol.trim()})`} value={text} onChangeText={setText} keyboardType="decimal-pad" autoFocus />
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} disabled={text.trim() === ''} loading={saving} />
        {account.creditLimitPaise !== null && <Button title="Remove the limit" variant="secondary" onPress={() => void save(true)} disabled={saving} />}
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  actions: { marginTop: 24, gap: 8 },
}));
