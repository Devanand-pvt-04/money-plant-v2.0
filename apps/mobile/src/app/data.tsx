import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { FormScroll } from '@/components/keyboard';
import { ErrorText, Field, makeStyles, radius, useColors } from '@/components/ui';
import { deleteAccount } from '@/lib/account';
import { isOffline } from '@/lib/errors';

const WORD = 'DELETE';

const POINTS = [
  'Your sign-in and everything stored with it are deleted from the server: entries, accounts, categories and budgets.',
  'This phone is emptied and signed out. Your other phones are signed out the next time they try to sync.',
  "It can't be undone. Signing up again with the same email starts an empty account.",
];

/**
 * ACC-4: delete the account, after a typed confirmation. The CSV export the
 * PRD offers first, and Clear all my data (ACC-7), come over from v1 next.
 */
export default function YourData() {
  const colors = useColors();
  const styles = useStyles();
  const [typed, setTyped] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toUpperCase() === WORD;

  async function confirm() {
    setWorking(true);
    setError(null);
    try {
      // Signed out afterwards, so the root layout opens the sign-in screen by itself.
      await deleteAccount();
    } catch (e) {
      setError(isOffline(e) ? 'Deleting needs the internet. Try again once you are online.' : "Couldn't delete your account. Try again in a minute.");
      setWorking(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.title}>Delete my account</Text>
      {POINTS.map((point) => (
        <View key={point} style={styles.point}>
          <View style={styles.bullet} />
          <Text style={[styles.body, styles.grow]}>{point}</Text>
        </View>
      ))}
      <Field label={`Type ${WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} placeholder={WORD} />
      {error && <ErrorText>{error}</ErrorText>}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready || working }}
        disabled={!ready || working}
        onPress={() => void confirm()}
        style={({ pressed }) => [styles.button, (!ready || working) && styles.disabled, pressed && styles.pressed]}
      >
        {working ? <ActivityIndicator color={colors.onInk} /> : <Text style={styles.buttonText}>Delete my account</Text>}
      </Pressable>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12 },
  title: { fontSize: 20, fontWeight: '700', color: colors.danger },
  point: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  bullet: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.muted, marginTop: 7 },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  grow: { flex: 1, minWidth: 0 },
  button: { minHeight: 52, borderRadius: radius.md, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  buttonText: { fontSize: 16, fontWeight: '700', color: colors.onInk },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.85 },
}));
