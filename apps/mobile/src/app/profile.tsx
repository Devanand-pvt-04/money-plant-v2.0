import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { CurrencyPicker, currencyLabel } from '@/components/currency-picker';
import { FormScroll } from '@/components/keyboard';
import { Button, ErrorText, Field, makeStyles, radius, useColors } from '@/components/ui';
import { isOffline, toError } from '@/lib/errors';
import { setHomeCurrency, useHomeCurrency } from '@/lib/home-currency';
import { getMe, updateMe, type Me } from '@/lib/me';

function problem(error: unknown, doing: string): string {
  return isOffline(error) ? `${doing} needs the internet. Try again once you're online.` : `${toError(error).message}.`;
}

/** The user's name and UPI ID: friends see the name on IOUs they share (IOU-2), and the UPI ID goes into "pay me" links (IOU-3). */
export default function Profile() {
  const colors = useColors();
  const styles = useStyles();
  const home = useHomeCurrency();
  const [pickingCurrency, setPickingCurrency] = useState(false);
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
}));
