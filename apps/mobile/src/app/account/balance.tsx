import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { LIABILITY_TYPES, currencyInfo, paise, parseMoney } from '@money-plant/core';
import type { LocalAccount } from '@money-plant/db-schema';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles } from '@/components/ui';
import { getAccount } from '@/lib/accounts';
import { setCurrentBalance } from '@/lib/ledger';

/**
 * NW-1: the user types today's balance and the opening balance is worked out
 * from it, so earlier entries keep their effect on history only. Typed in the
 * account's own currency (ACC-12).
 */
export default function SetBalance() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [account, setAccount] = useState<LocalAccount | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAccount(id).then(setAccount, () => {});
  }, [id]);

  if (!account) return <View style={styles.container} />;
  const liability = LIABILITY_TYPES.has(account.type);
  const symbol = currencyInfo(account.currency).symbol.trim();

  async function save() {
    if (!account) return;
    const parsed = parseMoney(text.trim(), account.currency);
    if (parsed === null) return setError('Enter the balance as a number, for example 12,500.50');
    setSaving(true);
    try {
      // Balances are signed: money owed on a card or loan is stored as negative.
      await setCurrentBalance(account.id, paise(liability ? -parsed : parsed));
      router.back();
    } catch {
      setError("Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.body}>
        {liability
          ? 'Enter what the card or lender says you owe right now. If the card is in credit, put a minus sign in front.'
          : 'Enter what the bank or app shows right now. Entries from before today keep their place in the history.'}
      </Text>
      <Field
        label={liability ? `Amount you owe now (${symbol})` : `Current balance (${symbol})`}
        value={text}
        onChangeText={setText}
        keyboardType="numbers-and-punctuation"
        autoFocus
      />
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} disabled={text.trim() === ''} loading={saving} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  actions: { marginTop: 24 },
}));
