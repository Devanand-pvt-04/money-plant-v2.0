import { type ComponentProps, useEffect, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { addMonthsToDate, dateKey, type CurrencyCode } from '@money-plant/core';
import { CurrencyPicker, currencyLabel } from '@/components/currency-picker';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, makeStyles, radius, useColors } from '@/components/ui';
import { importRange, type ImportProgress } from '@/lib/capture';
import { giveConsent } from '@/lib/consent';
import { isOffline, toError } from '@/lib/errors';
import { setHomeCurrency, useHomeCurrency } from '@/lib/home-currency';
import { getMe, updateMe } from '@/lib/me';
import { signOut } from '@/lib/session';
import { startSetup } from '@/lib/setup';
import { syncNow } from '@/lib/sync';
import { PRIVACY_POLICY_URL } from '@/lib/web-app';
import { hasSmsPermission, isSmsReaderAvailable } from '../../modules/sms-reader';

type Icon = ComponentProps<typeof Feather>['name'];

// A protection or control is named here only once the app has it (ACC-5).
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
    icon: 'cpu',
    title: 'AI from a hosted service',
    body: "For shops the app doesn't know, payees you ask about, lines you type in Quick add, questions you ask in Activity, new category icons and your month review, an AI model run by Groq, or by Cloudflare when Groq is busy, gets only what each task needs: a shop's name, a rough amount, your category names, the month's totals, or a line or question you type with your people's and accounts' names taken out. Never SMS text, account numbers or phone numbers. Neither service trains on it. You can turn AI off in Settings.",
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

const RANGES = [1, 3, 6, 12] as const;

type Step = 'welcome' | 'consent' | 'profile' | 'sms';

/**
 * ACC-5 and ACC-10: the first run. A new user sees a welcome, what happens to
 * their data, their name, UPI ID and home currency, then, on Android, SMS
 * access and how far back to read. Nothing of the app shows until the last
 * step; Home then has a card for the optional steps.
 */
export default function FirstRun() {
  const styles = useStyles();
  const [step, setStep] = useState<Step>('welcome');
  const smsStep = Platform.OS === 'android' && isSmsReaderAvailable;
  const total = smsStep ? 3 : 2;

  async function finish() {
    await startSetup();
    // The root layout opens the app once this is saved.
    await giveConsent();
  }

  return (
    <SafeAreaView style={styles.safe}>
      {step === 'welcome' && <Welcome onNext={() => setStep('consent')} />}
      {step === 'consent' && <Consent stepLabel={`Step 1 of ${total}`} onAgree={() => setStep('profile')} />}
      {step === 'profile' && <Profile stepLabel={`Step 2 of ${total}`} onNext={async () => (smsStep ? setStep('sms') : finish())} />}
      {step === 'sms' && <Sms stepLabel={`Step 3 of ${total}`} onDone={finish} />}
    </SafeAreaView>
  );
}

function Welcome({ onNext }: { onNext: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={[styles.title, styles.firstTitle]}>Welcome to Money Plant</Text>
      <Text style={styles.subtitle}>All your money in one place, kept up to date in a couple of minutes a day.</Text>
      {WELCOME.map((w) => (
        <View key={w.text} style={styles.welcomeRow}>
          <View style={styles.icon}>
            <Feather name={w.icon} size={18} color={colors.primary} />
          </View>
          <Text style={[styles.body, styles.grow, styles.welcomeText]}>{w.text}</Text>
        </View>
      ))}
      <Text style={styles.body}>Setting up takes about a minute.</Text>
      <View style={styles.actions}>
        <Button title="Get started" onPress={onNext} />
      </View>
    </FormScroll>
  );
}

function Consent({ stepLabel, onAgree }: { stepLabel: string; onAgree: () => void }) {
  const colors = useColors();
  const styles = useStyles();

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.step}>{stepLabel}</Text>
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
      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})} hitSlop={8}>
        <Text style={styles.link}>Read the full privacy policy</Text>
      </Pressable>
      <View style={styles.actions}>
        <Button title="I agree" onPress={onAgree} />
        <Button title="Not now, sign out" variant="secondary" onPress={() => void signOut()} />
      </View>
    </FormScroll>
  );
}

function Profile({ stepLabel, onNext }: { stepLabel: string; onNext: () => Promise<void> }) {
  const colors = useColors();
  const styles = useStyles();
  const [name, setName] = useState('');
  const [vpa, setVpa] = useState('');
  // ACC-11: the currency totals show in, picked here and changeable in Profile.
  const home = useHomeCurrency();
  const [currency, setCurrency] = useState<CurrencyCode>(home);
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getMe().then(
      (me) => {
        setName(me.name ?? '');
        setVpa(me.vpa ?? '');
      },
      () => {},
    );
  }, []);

  async function next(save: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (save) {
        await updateMe({ name, vpa });
        if (currency !== home) await setHomeCurrency(currency);
      }
      await onNext();
    } catch (e) {
      setError(isOffline(e) ? 'Saving this needs the internet. You can skip it for now and set it later in Profile.' : toError(e).message);
      setBusy(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.step}>{stepLabel}</Text>
      <Text style={styles.title}>About you</Text>
      <Text style={styles.subtitle}>People you share costs with see your name, and your UPI ID lets them pay you back in one tap.</Text>
      <Field label="Your name" value={name} onChangeText={setName} placeholder="Your name" maxLength={80} autoComplete="name" />
      <Field label="Your UPI ID (optional)" value={vpa} onChangeText={setVpa} placeholder="name@okaxis" autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.fieldLabel}>Home currency</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Home currency: ${currencyLabel(currency)}`}
        onPress={() => setPickingCurrency(true)}
        style={({ pressed }) => [styles.currencyRow, pressed && styles.pressed]}
      >
        <Text style={styles.currencyText}>{currencyLabel(currency)}</Text>
        <Feather name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      <Text style={styles.hint}>Totals and budgets show in this currency. Amounts in other currencies convert at each day's rate.</Text>
      <CurrencyPicker
        visible={pickingCurrency}
        title="Home currency"
        selected={currency}
        onClose={() => setPickingCurrency(false)}
        onPick={(code) => {
          setCurrency(code);
          setPickingCurrency(false);
        }}
      />
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Continue" onPress={() => void next(true)} loading={busy} disabled={!name.trim()} />
        <Button title="Skip for now" variant="secondary" onPress={() => void next(false)} disabled={busy} />
      </View>
    </FormScroll>
  );
}

function Sms({ stepLabel, onDone }: { stepLabel: string; onDone: () => Promise<void> }) {
  const styles = useStyles();
  const [allowed, setAllowed] = useState(hasSmsPermission());
  const [months, setMonths] = useState<(typeof RANGES)[number]>(6);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function allow() {
    setError(null);
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.READ_SMS,
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
    ]);
    const ok = Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
    setAllowed(ok);
    if (!ok) setError('Money Plant needs both SMS permissions. You can allow them later in Android Settings → Apps → Money Plant → Permissions.');
  }

  async function read() {
    setBusy(true);
    setError(null);
    try {
      // Entries already on the server (from another phone) come down first, so the messages match them instead of adding them twice.
      await syncNow().catch(() => {});
      const day = dateKey(new Date());
      setProgress(await importRange(addMonthsToDate(day, -months), day, setProgress));
      setImported(true);
    } catch (e) {
      setError(`Couldn't read the messages: ${toError(e).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function done() {
    setBusy(true);
    setError(null);
    try {
      await onDone();
    } catch (e) {
      setError(`Couldn't save that on this phone: ${toError(e).message}`);
      setBusy(false);
    }
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.step}>{stepLabel}</Text>
      <Text style={styles.title}>Read your bank SMS</Text>
      <Text style={styles.subtitle}>
        Money Plant checks messages from banks and other businesses, never from people, and reads only the ones about money. It finds your accounts and cards in them, and asks you about a sender it doesn't know yet. The text never leaves this phone.
      </Text>
      {!allowed ? (
        <Button title="Allow reading SMS" onPress={() => void allow()} />
      ) : (
        <>
          <Text style={styles.pointTitle}>How far back?</Text>
          <Chips>
            {RANGES.map((m) => (
              <Chip key={m} label={m === 1 ? '1 month' : `${m} months`} selected={months === m} onPress={() => setMonths(m)} />
            ))}
          </Chips>
          {progress && (
            <Text style={styles.body}>
              Read {progress.read} messages · {progress.created} new entries
            </Text>
          )}
          {!imported && <Button title="Read my messages" onPress={() => void read()} loading={busy} />}
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <Text style={styles.body}>
        Some messages are written in ways the app hasn't learnt yet. Those are listed in Settings → Bank SMS instead of being guessed into wrong entries, and you can share an anonymised copy so it learns.
      </Text>
      <View style={styles.actions}>
        <Button title={imported ? 'Open Money Plant' : 'Skip for now'} variant={imported ? 'primary' : 'secondary'} onPress={() => void done()} disabled={busy} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  container: { padding: 24, paddingBottom: 48, gap: 16 },
  step: { fontSize: 13, fontWeight: '600', color: colors.primary, marginTop: 16 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginTop: 4 },
  firstTitle: { marginTop: 20 },
  subtitle: { fontSize: 16, color: colors.muted, lineHeight: 22 },
  point: { flexDirection: 'row', gap: 14 },
  welcomeRow: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0, gap: 4 },
  pointTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  welcomeText: { color: colors.text, fontSize: 15 },
  fieldLabel: { fontSize: 13, color: colors.muted, marginTop: 4 },
  currencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  currencyText: { flex: 1, fontSize: 15, color: colors.text },
  pressed: { backgroundColor: colors.pressed },
  hint: { fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: -8 },
  actions: { marginTop: 8, gap: 12 },
  link: { fontSize: 15, fontWeight: '600', color: colors.primary },
}));
