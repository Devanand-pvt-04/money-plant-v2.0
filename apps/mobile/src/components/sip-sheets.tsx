import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { addDays, dateKey, paise, parseMoney, scaleDecimal, type DateKey, type Paise, type SipOrder } from '@money-plant/core';
import { confirmOrder, setSip } from '@/lib/funds';
import { formatE4 } from './format';
import { Sheet } from './sheet';
import { Button, Chip, Chips, ErrorText, Field, makeStyles } from './ui';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (key: DateKey) => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${SHORT_MONTHS[m - 1]}`;
};
const isWeekend = (key: DateKey) => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 || day === 6;
};

/**
 * Decision 0054: the user sets a fund's SIP, the day money leaves the bank
 * and the amount, or marks it stopped. A later CAS import keeps what they set.
 */
export function SipSheet({ accountId, current, visible, onClose }: { accountId: string; current: { day: number | null; amount: Paise | null }; visible: boolean; onClose: () => void }) {
  const styles = useStyles();
  const [day, setDay] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setDay(current.day ? String(current.day) : '');
    setAmount(current.amount ? String(current.amount / 100) : '');
    setError(null);
    setSaving(false);
    // Opening the sheet starts from the SIP as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  async function save(stop: boolean) {
    setError(null);
    let sip: { day: number; amount: Paise } | null = null;
    if (!stop) {
      const d = Number(day.trim());
      const parsed = parseMoney(amount, 'INR');
      if (!Number.isInteger(d) || d < 1 || d > 31) return setError('Enter the day of the month, from 1 to 31');
      if (parsed === null || parsed <= 0) return setError('Enter the amount as a number above zero');
      sip = { day: d, amount: paise(parsed) };
    }
    setSaving(true);
    try {
      await setSip(accountId, sip);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={current.amount ? 'Change SIP' : 'Add a SIP'}>
      <View style={styles.body}>
        <Field label="Debit day of the month" value={day} onChangeText={setDay} keyboardType="number-pad" maxLength={2} placeholder="15" accessibilityLabel="Debit day of the month" />
        <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="5000" accessibilityLabel="SIP amount" />
        <Text style={styles.meta}>The day money leaves your bank, not the day units are priced. What you set here stays, even after a new statement import.</Text>
        {error && <ErrorText>{error}</ErrorText>}
        <Button title="Save" loading={saving} onPress={() => void save(false)} />
        {current.amount ? <Button title="SIP stopped" variant="secondary" disabled={saving} onPress={() => void save(true)} /> : null}
      </View>
    </Sheet>
  );
}

/**
 * Decision 0054: confirms one SIP order from the fund house's message: the
 * NAV day it was priced at and, optionally, the exact units. Without units
 * the app prices it at AMFI's NAV of that day.
 */
export function OrderSheet({ accountId, order, focus, onClose }: { accountId: string; order: SipOrder | null; focus: 'units' | 'day'; onClose: () => void }) {
  const styles = useStyles();
  const [navDate, setNavDate] = useState<DateKey | null>(null);
  const [units, setUnits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!order) return;
    setNavDate(order.navDate);
    setUnits(order.stage === 'confirmed' && order.unitsE4 > 0 ? formatE4(order.unitsE4, 4).replace(/,/g, '') : '');
    setError(null);
    setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  if (!order) return null;
  const today = dateKey(new Date());
  // From the debit day to a week after it, and never past today.
  const days: DateKey[] = [];
  for (let i = 0; i <= 7; i++) {
    const key = addDays(order.on, i);
    if (key > today) break;
    if (!isWeekend(key) || key === order.navDate) days.push(key);
  }

  async function save(clear: boolean) {
    if (!order?.id) return;
    setError(null);
    let unitsE4: number | null = null;
    if (!clear && units.trim()) {
      unitsE4 = scaleDecimal(units.trim().replace(/,/g, ''), 4);
      if (unitsE4 === null || unitsE4 <= 0) return setError('Enter the units as a number above zero, like 12.341');
    }
    if (!clear && !navDate) return setError('Pick the NAV day');
    setSaving(true);
    try {
      await confirmOrder({ id: order.id, on: order.on }, accountId, clear ? null : { navDate: navDate!, unitsE4 });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
      setSaving(false);
    }
  }

  return (
    <Sheet visible={order !== null} onClose={onClose} title={focus === 'units' ? 'Exact units' : 'NAV day'}>
      <View style={styles.body}>
        <Text style={styles.meta}>
          From the fund house's SMS or email for the payment of {dayLabel(order.on)}.
        </Text>
        <Text style={styles.label}>NAV day</Text>
        <Chips>
          {days.map((key) => (
            <Chip key={key} label={dayLabel(key)} selected={navDate === key} onPress={() => setNavDate(key)} />
          ))}
        </Chips>
        <Field
          label={focus === 'units' ? 'Units allotted' : 'Units allotted (if you have them)'}
          value={units}
          onChangeText={setUnits}
          keyboardType="decimal-pad"
          placeholder="12.341"
          autoFocus={focus === 'units'}
          accessibilityLabel="Units allotted"
        />
        <Text style={styles.meta}>Without units, the app uses AMFI's NAV of that day. The day you pick also teaches the app when this fund prices its SIPs.</Text>
        {error && <ErrorText>{error}</ErrorText>}
        <Button title="Save" loading={saving} onPress={() => void save(false)} />
        {order.stage === 'confirmed' && <Button title="Let the app work it out" variant="secondary" disabled={saving} onPress={() => void save(true)} />}
      </View>
    </Sheet>
  );
}

const useStyles = makeStyles((colors) => ({
  body: { gap: 10, paddingBottom: 4 },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
}));
