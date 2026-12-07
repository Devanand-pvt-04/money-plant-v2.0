import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles } from '@/components/ui';
import { isOffline, toError } from '@/lib/errors';
import { getMe, updateMe, type Me } from '@/lib/me';

function problem(error: unknown, doing: string): string {
  return isOffline(error) ? `${doing} needs the internet. Try again once you're online.` : `${toError(error).message}.`;
}

/** The user's name and UPI ID: friends see the name on IOUs they share (IOU-2), and the UPI ID goes into "pay me" links (IOU-3). */
export default function Profile() {
  const styles = useStyles();
  const [me, setMe] = useState<Me | null>(null);
  const [name, setName] = useState('');
  const [vpa, setVpa] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getMe().then(
      (loaded) => {
        setMe(loaded);
        setName(loaded.name ?? '');
        setVpa(loaded.vpa ?? '');
      },
      (e) => setError(problem(e, 'Your profile')),
    );
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await updateMe({ name, vpa });
      router.back();
    } catch (e) {
      setError(problem(e, 'Saving'));
      setSaving(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      {me?.email && <Text style={styles.meta}>Signed in as {me.email}</Text>}
      <Field label="Your name" value={name} onChangeText={setName} placeholder="Your name" maxLength={80} autoComplete="name" />
      <Text style={styles.hint}>People you share entries with see this name.</Text>
      <Field
        label="Your UPI ID"
        value={vpa}
        onChangeText={setVpa}
        placeholder="name@okaxis"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
      />
      <Text style={styles.hint}>Goes into the reminders you send, so people can pay you back in one tap.</Text>
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} disabled={!me} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { paddingHorizontal: 20, paddingBottom: 48 },
  meta: { fontSize: 13, color: colors.muted, marginTop: 8 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 6, lineHeight: 17 },
  actions: { marginTop: 24 },
}));
