import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles } from '@/components/ui';
import { getAccount, updateAccount } from '@/lib/accounts';

/**
 * NW-4: an account's name, bank and last 4 digits. The last digits help SMS
 * find the right account. The type and currency stay as they were added.
 */
export default function AccountDetails() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [last4, setLast4] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAccount(id).then((found) => {
      if (!found) return;
      setName(found.name);
      setInstitution(found.institution ?? '');
      setLast4(found.last4 ?? '');
      setLoaded(true);
    }, () => {});
  }, [id]);

  if (!loaded) return <View style={styles.container} />;

  async function save() {
    setError(null);
    setSaving(true);
    try {
      await updateAccount(id, { name, institution, last4 });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Field label="Name" value={name} onChangeText={setName} placeholder="Salary account" maxLength={80} />
      <Field label="Bank or provider (optional)" value={institution} onChangeText={setInstitution} placeholder="Your bank" maxLength={80} />
      <Field label="Last 4 digits (optional)" value={last4} onChangeText={setLast4} keyboardType="number-pad" maxLength={4} placeholder="1234" />
      <Text style={styles.note}>Bank SMS name an account by its last digits, so these help them reach the right account.</Text>
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} disabled={name.trim() === ''} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48 },
  note: { fontSize: 13, color: colors.muted, lineHeight: 18, marginTop: 8 },
  actions: { marginTop: 24 },
}));
