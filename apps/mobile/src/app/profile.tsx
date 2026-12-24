import { useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { CurrencyPicker, currencyLabel } from '@/components/currency-picker';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, makeStyles, radius, useColors } from '@/components/ui';
import type { IdentifierKind } from '@money-plant/matcher';
import { isOffline, toError } from '@/lib/errors';
import { setHomeCurrency, useHomeCurrency } from '@/lib/home-currency';
import { addMyIdentifier, loadMyIdentifiers, removeMyIdentifier, setMyIdentifierShared, type MyIdentifier } from '@/lib/identity';
import { getMe, updateMe, type Me } from '@/lib/me';

const KINDS: { kind: IdentifierKind; label: string; placeholder: string }[] = [
  { kind: 'upi', label: 'UPI ID', placeholder: 'name@okaxis' },
  { kind: 'phone', label: 'Mobile', placeholder: '10-digit number' },
  { kind: 'bank_account', label: 'Bank account', placeholder: 'Last 4 digits, like 1234' },
  { kind: 'payee_name', label: 'Name on bank', placeholder: 'As your bank prints it' },
];

const KIND_LABEL: Record<IdentifierKind, string> = { upi: 'UPI ID', phone: 'Mobile', bank_account: 'Bank account', payee_name: 'Name your bank shows' };

function shown(id: MyIdentifier): string {
  if (id.kind === 'bank_account') return `${id.label ? `${id.label.toUpperCase()} ` : ''}••${id.value.slice(-4)}`;
  return id.kind === 'payee_name' ? id.value.toUpperCase() : id.value;
}

function problem(error: unknown, doing: string): string {
  return isOffline(error) ? `${doing} needs the internet. Try again once you're online.` : `${toError(error).message}.`;
}

/**
 * The user's name and UPI ID: friends see the name on IOUs they share
 * (IOU-2), and the UPI ID goes into "pay me" links (IOU-3). Below them,
 * everything that identifies the user's payments (decision 0025): linked
 * friends' phones use the shared ones, this phone uses all of them to tell
 * transfers between the user's own accounts.
 */
export default function Profile() {
  const colors = useColors();
  const styles = useStyles();
  const home = useHomeCurrency();
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [name, setName] = useState('');
  const [vpa, setVpa] = useState('');
  const [mine, setMine] = useState<MyIdentifier[]>([]);
  const [kind, setKind] = useState<IdentifierKind>('upi');
  const [value, setValue] = useState('');
  const [bank, setBank] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getMe()
      .then((loaded) => {
        setMe(loaded);
        setName(loaded.name ?? '');
        setVpa(loaded.vpa ?? '');
        return loadMyIdentifiers(loaded.id).then(setMine);
      })
      .catch((e) => setError(problem(e, 'Your profile')));
  }, []);

  async function change(task: (userId: string) => Promise<void>) {
    if (!me) return;
    setError(null);
    try {
      await task(me.id);
      setMine(await loadMyIdentifiers(me.id));
    } catch (e) {
      setError(problem(e, 'Changing your profile'));
    }
  }

  async function add() {
    setAdding(true);
    await change((userId) => addMyIdentifier(userId, kind, value, kind === 'bank_account' ? bank || null : null));
    setValue('');
    setBank('');
    setAdding(false);
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await updateMe({ name, vpa });
      // The main UPI ID identifies the user's payments too.
      if (me && vpa.trim()) await addMyIdentifier(me.id, 'upi', vpa);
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

      <Text style={styles.label}>How payments from you look</Text>
      <Text style={styles.hint}>
        Your UPI IDs, mobile number, bank accounts and the names your banks print. Friends you're linked with get the ones you share, so their phones know a
        payment is from you whichever app or account you use. This phone uses all of them to spot transfers between your own accounts. Bank accounts are
        shared as bank and last 4 digits only.
      </Text>
      <View style={styles.list}>
        {mine.map((id) => (
          <View key={id.id} style={styles.item}>
            <View style={styles.grow}>
              <Text style={styles.itemKind}>{KIND_LABEL[id.kind]}</Text>
              <Text style={styles.rowText}>{shown(id)}</Text>
            </View>
            <Text style={styles.itemKind}>{id.shared ? 'Friends see it' : 'Only you'}</Text>
            <Switch
              accessibilityLabel={`Share ${shown(id)} with friends`}
              value={id.shared}
              onValueChange={(on) => void change((userId) => setMyIdentifierShared(userId, id.id, on))}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${shown(id)}`} hitSlop={8} onPress={() => void change((userId) => removeMyIdentifier(userId, id.id))}>
              <Feather name="x" size={18} color={colors.muted} />
            </Pressable>
          </View>
        ))}
      </View>
      <Chips>
        {KINDS.map((k) => (
          <Chip key={k.kind} label={k.label} selected={kind === k.kind} onPress={() => setKind(k.kind)} />
        ))}
      </Chips>
      {kind === 'bank_account' && <Field label="Bank" value={bank} onChangeText={setBank} placeholder="Bank name, like HDFC" autoCapitalize="characters" />}
      <Field
        label={KINDS.find((k) => k.kind === kind)!.label}
        value={value}
        onChangeText={setValue}
        placeholder={KINDS.find((k) => k.kind === kind)!.placeholder}
        autoCapitalize={kind === 'payee_name' ? 'characters' : 'none'}
        autoCorrect={false}
        keyboardType={kind === 'phone' || kind === 'bank_account' ? 'number-pad' : 'default'}
      />
      <View style={styles.addRow}>
        <Button title="Add" variant="secondary" onPress={() => void add()} loading={adding} disabled={!value.trim() || !me} />
      </View>

      <Text style={styles.label}>Home currency</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Home currency: ${currencyLabel(home)}`}
        onPress={() => setPickingCurrency(true)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Text style={styles.rowText}>{currencyLabel(home)}</Text>
        <Feather name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      <Text style={styles.hint}>Totals and budgets show in this currency. Amounts in other currencies convert at each day's rate.</Text>
      <CurrencyPicker
        visible={pickingCurrency}
        title="Home currency"
        selected={home}
        onClose={() => setPickingCurrency(false)}
        onPick={(code) => {
          setPickingCurrency(false);
          setHomeCurrency(code).catch((e) => setError(problem(e, 'Changing it')));
        }}
      />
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
  label: { fontSize: 13, color: colors.muted, marginBottom: 6, marginTop: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowText: { flex: 1, fontSize: 15, color: colors.text },
  pressed: { backgroundColor: colors.pressed },
  addRow: { marginTop: 12 },
  list: { gap: 8, marginTop: 10, marginBottom: 6 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  grow: { flex: 1 },
  itemKind: { fontSize: 12, color: colors.muted },
}));
