import { type ComponentProps, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, makeStyles, useColors } from '@/components/ui';
import { giveConsent } from '@/lib/consent';
import { signOut } from '@/lib/session';

type Icon = ComponentProps<typeof Feather>['name'];

// A protection or control is named here only once the app has it (ACC-5): the
// AI point comes with the AI runner and its switch, and export and delete with
// their screens.
const POINTS: { icon: Icon; title: string; body: string }[] = [
  {
    icon: 'message-square',
    title: 'Payment messages stay on this phone',
    body: 'With your permission, the app checks SMS from banks and other businesses, never from people, and payment notifications from apps you choose. It reads only the ones about money, on this phone. The message text never leaves the phone; only the amount, date, account and payee are saved.',
  },
  {
    icon: 'cloud',
    title: 'Your ledger is kept in the cloud',
    body: 'Entries, accounts and budgets sync to your account on our server, run on Supabase, so a new phone gets them back. Other users can read none of it; someone sees only an item you choose to share with them.',
  },
  {
    icon: 'eye',
    title: 'Who runs the server',
    body: "Money Plant is run by its developer, not a company. As the server's admin, the developer could technically see your entries, but doesn't look.",
  },
  {
    icon: 'users',
    title: 'Contacts are matched on the phone',
    body: 'If you allow contacts, payees are matched to names on this phone. Your contacts are never uploaded.',
  },
  {
    icon: 'file-text',
    title: 'Statements are read, not kept',
    body: 'A bank statement or CAS PDF you import goes to the statement reader once, to be read. It returns only the rows, never your name or address, and keeps nothing.',
  },
];

const WELCOME: { icon: Icon; text: string }[] = [
  { icon: 'message-square', text: 'Your bank SMS fill the ledger, so there is little to type' },
  { icon: 'pie-chart', text: 'Budgets tell you mid-month if you are heading over' },
  { icon: 'users', text: 'Costs shared with friends settle through your own UPI app' },
];

/**
 * ACC-5: the first run. A new user sees a welcome, then what happens to their
 * data, and nothing of the app until they agree. The profile and SMS steps
 * join as those features move over.
 */
export default function FirstRun() {
  const styles = useStyles();
  const [step, setStep] = useState<'welcome' | 'consent'>('welcome');
  return (
    <SafeAreaView style={styles.safe}>
      {step === 'welcome' ? <Welcome onNext={() => setStep('consent')} /> : <Consent />}
    </SafeAreaView>
  );
}

function Welcome({ onNext }: { onNext: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.title}>Welcome to Money Plant</Text>
      <Text style={styles.subtitle}>All your money in one place, kept up to date in a couple of minutes a day.</Text>
      {WELCOME.map((w) => (
        <View key={w.text} style={styles.welcomeRow}>
          <View style={styles.icon}>
            <Feather name={w.icon} size={18} color={colors.primary} />
          </View>
          <Text style={[styles.body, styles.grow, styles.welcomeText]}>{w.text}</Text>
        </View>
      ))}
      <View style={styles.actions}>
        <Button title="Get started" onPress={onNext} />
      </View>
    </FormScroll>
  );
}

function Consent() {
  const colors = useColors();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function agree() {
    setBusy(true);
    setError(null);
    try {
      // The root layout opens the app once this is saved.
      await giveConsent();
    } catch {
      setError("Couldn't save that on this phone. Try again.");
      setBusy(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your data</Text>
      <Text style={styles.subtitle}>Money Plant fills your ledger mostly from bank SMS. Here's what happens to your data.</Text>
      {POINTS.map((p) => (
        <View key={p.title} style={styles.point}>
          <View style={styles.icon}>
            <Feather name={p.icon} size={18} color={colors.primary} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.pointTitle}>{p.title}</Text>
            <Text style={styles.body}>{p.body}</Text>
          </View>
        </View>
      ))}
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="I agree" onPress={() => void agree()} loading={busy} />
        <Button title="Not now, sign out" variant="secondary" onPress={() => void signOut()} disabled={busy} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  container: { padding: 24, paddingBottom: 48, gap: 16 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginTop: 20 },
  subtitle: { fontSize: 16, color: colors.muted, lineHeight: 22 },
  point: { flexDirection: 'row', gap: 14 },
  welcomeRow: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0, gap: 4 },
  pointTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  welcomeText: { color: colors.text, fontSize: 15 },
  actions: { marginTop: 8, gap: 12 },
}));
