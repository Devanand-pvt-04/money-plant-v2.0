import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import {
  addMonthsToDate,
  dateKey,
  daysBetween,
  isBalanceScheme,
  isScheme,
  maturityValue,
  paise,
  parseRupees,
  SCHEMES,
  valueOn,
  type DateKey,
  type DepositKind,
  type DepositPayout,
  type DepositTerms,
  type SchemeKind,
} from '@money-plant/core';
import { FormScroll } from '@/components/keyboard';
import { AccountPicker, accountLabel } from '@/components/account-picker';
import { DateField } from '@/components/date-field';
import { formatAmount, formatDay, formatE4 } from '@/components/format';
import { Button, Chip, Chips, ErrorText, Field, radius, useColors, makeStyles } from '@/components/ui';
import { getDeposit, saveDeposit, suggestPayee } from '@/lib/deposits';
import { toError } from '@/lib/errors';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { requestNotificationPermission } from '@/lib/notifications';

/** Deposits are in rupees (decision 0017). */
const rupees = (amount: number) => formatAmount(amount, 'INR');
/** Accounts that can pay into a deposit: the user's own rupee accounts, not other deposits or investments. */
const PAYING_TYPES = new Set(['bank', 'cash', 'wallet', 'credit_card', 'custom']);

const PAYOUTS: { value: DepositPayout; label: string }[] = [
  { value: 'reinvest', label: 'Added to the FD' },
  { value: 'monthly', label: 'Paid out monthly' },
  { value: 'quarterly', label: 'Paid out quarterly' },
];

/** "7.25" or "7.25%" to basis points, without floating point. */
function parseRate(text: string): number | null {
  const match = /^\s*(\d{1,2})(?:\.(\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bp <= 3000 ? bp : null;
}
const rateText = (bp: number) => formatE4(bp * 100, 2);
const rupeeText = (amount: number) => formatE4(amount * 100, 2);
const tenureMonths = (start: DateKey, maturity: DateKey) => {
  for (let m = 1; m <= 600; m++) if (addMonthsToDate(start, m) === maturity) return String(m);
  return '';
};

interface Payer {
  id: string;
  label: string;
}

/** EPF has no maturity the app tracks; this stands in for "until retirement". */
const EPF_MONTHS = 420;
const SCHEME_KINDS = Object.keys(SCHEMES) as SchemeKind[];

/** NW-2, NW-6: the terms of an FD, RD or savings scheme, from which the app works out interest, maturity and reminders. */
export default function DepositTermsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const params = useLocalSearchParams<{ account: string }>();
  const [kind, setKind] = useState<DepositKind | null>(null);
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [start, setStart] = useState<DateKey>(dateKey(new Date()));
  const [months, setMonths] = useState('12');
  const [maturity, setMaturity] = useState<DateKey>(addMonthsToDate(dateKey(new Date()), 12));
  const [payout, setPayout] = useState<DepositPayout>('reinvest');
  const [payer, setPayer] = useState<Payer | null>(null);
  const [payee, setPayee] = useState('');
  const [picking, setPicking] = useState(false);
  const [payers, setPayers] = useState<AccountBalance[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      const [existing, balances] = await Promise.all([getDeposit(params.account), listAccountBalances()]);
      setPayers(balances.filter((b) => b.account.currency === 'INR' && PAYING_TYPES.has(b.account.type)));
      const account = balances.find((b) => b.account.id === params.account)?.account;
      const initial: DepositKind = existing?.kind ?? (account?.type === 'rd' ? 'rd' : account?.type === 'savings_scheme' ? 'ppf' : 'fd');
      setKind(initial);
      if (!existing) {
        if (isScheme(initial)) pickScheme(initial, dateKey(new Date()));
        return;
      }
      if (!isBalanceScheme(existing.kind) || existing.amountPaise > 100) setAmount(rupeeText(existing.amountPaise));
      setRate(rateText(existing.rateBp));
      setStart(existing.startDate);
      setMaturity(existing.maturityDate);
      setMonths(tenureMonths(existing.startDate, existing.maturityDate));
      setPayout(existing.payout);
      setPayee(existing.payee ?? '');
      const from = balances.find((b) => b.account.id === existing.paidFromAccountId);
      if (from) setPayer({ id: from.account.id, label: accountLabel(from.account) });
    })().catch(() => setError("Couldn't read this deposit on this phone. Try again."));
  }, [params.account]);

  function pickScheme(next: SchemeKind, from: DateKey = start) {
    setKind(next);
    setRate(rateText(SCHEMES[next].rateBp));
    const m = SCHEMES[next].months ?? EPF_MONTHS;
    setMonths(String(m));
    setMaturity(addMonthsToDate(from, m));
  }

  if (!kind) return null;
  const rd = kind === 'rd';
  const scheme = isScheme(kind);
  const balanceScheme = isBalanceScheme(kind);
  const epf = kind === 'epf';
  // PPF and Sukanya Samriddhi take any amount; what's typed is only the usual contribution. EPF has none.
  const parsedAmount = balanceScheme && amount.trim() === '' ? paise(100) : parseRupees(amount);
  const rateBp = parseRate(rate);
  const terms: DepositTerms | null =
    parsedAmount !== null && parsedAmount > 0 && rateBp !== null && maturity > start
      ? { kind, amount: parsedAmount, rateBp, startDate: start, maturityDate: maturity, payout: kind === 'fd' ? payout : 'reinvest' }
      : null;

  function changeStart(key: DateKey) {
    setStart(key);
    const m = Number(months);
    if (m > 0) setMaturity(addMonthsToDate(key, m));
  }
  function changeMonths(text: string) {
    setMonths(text);
    const m = Number(text);
    if (Number.isInteger(m) && m > 0 && m <= 600) setMaturity(addMonthsToDate(start, m));
  }
  async function fillPayee() {
    if (payee.trim() !== '' || parsedAmount === null || parsedAmount <= 0) return;
    const seen = await suggestPayee(parsedAmount);
    if (seen) setPayee(seen);
  }

  async function save() {
    if (parsedAmount === null || parsedAmount <= 0) return setError(rd ? 'Enter the monthly instalment, for example 12,000' : balanceScheme ? 'Enter the usual contribution as a number, or leave it empty' : 'Enter the amount deposited, for example 1,00,000');
    if (rateBp === null) return setError('Enter the interest rate as a number, for example 7.25');
    if (maturity <= start) return setError('The maturity date must be after the start date');
    setSaving(true);
    setError(null);
    try {
      await saveDeposit({
        accountId: params.account,
        kind: kind ?? (rd ? 'rd' : 'fd'),
        amount: parsedAmount,
        rateBp,
        startDate: start,
        maturityDate: maturity,
        payout: kind === 'fd' ? payout : 'reinvest',
        paidFromAccountId: payer?.id ?? null,
        payee: payee.trim() || null,
      });
    } catch (e) {
      setSaving(false);
      return setError(toError(e).message);
    }
    await requestNotificationPermission().catch(() => false);
    router.back();
  }

  const preview = terms && !balanceScheme && previewOf(terms);
  return (
    <>
      <FormScroll contentContainerStyle={styles.container}>
        {scheme && (
          <>
            <Text style={styles.label}>Scheme</Text>
            <Chips>
              {SCHEME_KINDS.map((k) => (
                <Chip key={k} label={SCHEMES[k].label} selected={kind === k} onPress={() => pickScheme(k)} />
              ))}
            </Chips>
            <Text style={styles.hint}>{SCHEMES[kind as SchemeKind].long}. The rate is the current government rate; change it if yours differs.</Text>
          </>
        )}
        {!epf && (
          <Field
            label={rd ? 'Monthly instalment (₹)' : balanceScheme ? 'Usual contribution (₹, optional)' : 'Amount deposited (₹)'}
            value={amount}
            onChangeText={setAmount}
            onBlur={() => void fillPayee()}
            keyboardType="decimal-pad"
            placeholder={rd ? '12,000' : balanceScheme ? '12,500' : '1,00,000'}
          />
        )}
        <Field label="Interest rate (% a year)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="7.25" />
        <DateField label={rd ? 'First instalment' : epf ? 'Joined on' : scheme ? 'Opened on' : 'Start date'} value={start} onChange={changeStart} />
        {!epf && (
          <>
            <Field label="Tenure (months)" value={months} onChangeText={changeMonths} keyboardType="number-pad" placeholder="12" />
            <DateField label="Matures on" value={maturity} min={start} onChange={setMaturity} />
          </>
        )}

        {kind === 'fd' && (
          <>
            <Text style={styles.label}>Interest</Text>
            <Chips>
              {PAYOUTS.map((p) => (
                <Chip key={p.value} label={p.label} selected={payout === p.value} onPress={() => setPayout(p.value)} />
              ))}
            </Chips>
          </>
        )}

        {epf ? (
          <Text style={styles.hint}>
            Your employer pays into EPF, so nothing is matched from your bank. Update the balance from your EPFO passbook now and then; interest is
            worked out on top of it.
          </Text>
        ) : (
          <>
            <Text style={styles.label}>{rd ? 'Instalments paid from' : 'Paid from'}</Text>
            <Pressable accessibilityRole="button" onPress={() => setPicking(true)} style={({ pressed }) => [styles.picker, pressed && styles.pressed]}>
              <Text style={[styles.pickerText, !payer && styles.placeholder]}>{payer?.label ?? 'Pick an account (optional)'}</Text>
              <Feather name="chevron-down" size={18} color={colors.muted} />
            </Pressable>
            <Field
              label={rd || balanceScheme ? 'Payee on the payment SMS' : 'Payee on the payment SMS (optional)'}
              value={payee}
              onChangeText={setPayee}
              autoCapitalize="characters"
              placeholder={rd ? 'As the bank SMS names it' : balanceScheme ? 'PPF' : 'Leave empty to match any payee'}
              maxLength={80}
            />
            <Text style={styles.hint}>
              {rd
                ? 'Debits of the instalment to this payee become payments into this RD, so they stop counting as spending.'
                : balanceScheme
                  ? 'Debits of any amount to this payee become payments into this account, so they stop counting as spending. Interest is worked out on each month’s balance after the 5th and added every 31 March.'
                  : `A debit of this amount within 3 days of the start date becomes the payment into this ${scheme ? SCHEMES[kind as SchemeKind].label : 'FD'}.`}
            </Text>
          </>
        )}

        {preview && (
          <View style={styles.preview}>
            <Text style={styles.previewText}>{preview}</Text>
          </View>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <View style={styles.actions}>
          <Button title="Save" onPress={() => void save()} loading={saving} disabled={(!balanceScheme && amount.trim() === '') || rate.trim() === ''} />
        </View>
      </FormScroll>
      <AccountPicker
        visible={picking}
        title={rd ? 'Instalments paid from' : 'Paid from'}
        accounts={payers}
        exclude={[params.account]}
        onPick={(b) => {
          setPayer({ id: b.account.id, label: accountLabel(b.account) });
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
    </>
  );
}

function previewOf(terms: DepositTerms): string {
  const today = dateKey(new Date());
  const matures = `Matures on ${formatDay(`${terms.maturityDate}T12:00:00`)} at about ${rupees(maturityValue(terms))}.`;
  return daysBetween(terms.startDate, today) > 0 ? `${matures} Worth about ${rupees(valueOn(terms, today))} today.` : matures;
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 4 },
  label: { fontSize: 14, color: colors.muted, marginTop: 12, marginBottom: 6 },
  picker: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.pressed },
  pickerText: { flex: 1, fontSize: 16, color: colors.text },
  placeholder: { color: colors.muted },
  hint: { fontSize: 13, color: colors.muted, lineHeight: 19, marginTop: 4 },
  preview: { padding: 14, borderRadius: radius.md, backgroundColor: colors.subtle, marginTop: 12 },
  previewText: { fontSize: 14, color: colors.text, lineHeight: 20 },
  actions: { marginTop: 20 },
}));
