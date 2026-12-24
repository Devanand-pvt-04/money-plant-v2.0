import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles } from '@/components/ui';
import { getAccount } from '@/lib/accounts';
import { setBillingCycle } from '@/lib/cards';

const asNumber = (text: string) => (text.trim() === '' ? null : /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

/**
 * Decision 0024: a credit card's billing cycle. Statement SMS fill it in;
 * the user can set or correct it here.
 */
export default function BillingCycle() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [day, setDay] = useState('');
  const [days, setDays] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAccount(id).then((found) => {
      if (found?.statementDay != null) setDay(String(found.statementDay));
      if (found?.dueDays != null) setDays(String(found.dueDays));
    }, () => {});
  }, [id]);

  async function save() {
    const statementDay = asNumber(day);
    const dueDays = asNumber(days);
    if (Number.isNaN(statementDay) || (statementDay !== null && (statementDay < 1 || statementDay > 31))) return setError('The statement day is a day of the month, 1 to 31');
    if (Number.isNaN(dueDays) || (dueDays !== null && dueDays > 60)) return setError('Days to pay is a number of days, usually 15 to 20');
    setSaving(true);
    try {
      await setBillingCycle(id, statementDay, dueDays);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.body}>The card's statement SMS teach the app these. With them, the card's page shows this cycle's spending and when the bill is due.</Text>
      <Field label="Statement day (day of the month)" value={day} onChangeText={setDay} keyboardType="number-pad" maxLength={2} autoFocus />
      <Field label="Days to pay after the statement" value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={2} />
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  actions: { marginTop: 24 },
}));
