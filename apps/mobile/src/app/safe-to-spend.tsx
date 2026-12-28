import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { isDateKey, parseMoney, paise, type DateKey, type Forecast } from '@money-plant/core';
import { DateField } from '@/components/date-field';
import { formatDate, formatSummary } from '@/components/format';
import { LineChart } from '@/components/line-chart';
import { LinkRow } from '@/components/option-row';
import { Sheet } from '@/components/sheet';
import { Button, Card, Chip, Chips, ErrorText, MoneyCard, SectionTitle, figures, makeStyles, radius, useColors } from '@/components/ui';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { setSafeSettings, useSafeSettings } from '@/lib/safe-settings';
import { cardPaidOn, checkAfford, daysUntil, isDefaultSpending, loadSafeToSpend, type AffordResult, type SafeToSpend } from '@/lib/safe-to-spend';
import { useLedger } from '@/lib/use-ledger';

const day = (key: DateKey) => formatDate(`${key}T12:00:00`);
const PART_CHOICES = [3, 6, 9, 12];
/** How a typed question was read (AI-0: AI failing only adds a line). */
const BY_NOTE: Record<string, string> = {
  ai: 'Read from your question with AI. Check the amount and the day.',
  'phone-no-answer': 'AI didn’t answer in time, so the phone filled in what it could read.',
  'phone-limit': 'Today’s AI allowance is used up, so the phone filled in what it could read.',
};

/**
 * HOME-6 (decision 0059): what is safe to spend until the next income day,
 * how it was worked out, and "Can I afford it?". Every number is a sum the
 * phone makes from the ledger; nothing here waits on AI. Decision 0061: the
 * forecast first, the sum as plain rows, "Can I afford it?" and the two
 * settings in sheets, so the page is two cards instead of four.
 */
export default function SafeToSpendScreen() {
  const colors = useColors();
  const styles = useStyles();
  const settings = useSafeSettings();
  const params = useLocalSearchParams<{ amount?: string; date?: string; parts?: string; card?: string; what?: string; by?: string }>();
  const { data } = useLedger<[SafeToSpend, AccountBalance[]] | null>(() => Promise.all([loadSafeToSpend(settings), listAccountBalances()]), null, 'safe-to-spend');
  const safe = data?.[0] ?? null;
  const balances = data?.[1] ?? [];
  const cards = balances.filter((b) => b.account.type === 'credit_card');

  // Can I afford it?, filled from a question when one opened the screen.
  const [amountText, setAmountText] = useState(params.amount ?? '');
  const [when, setWhen] = useState<DateKey | null>(params.date && isDateKey(params.date) ? params.date : null);
  const [parts, setParts] = useState(params.parts ? Math.max(1, Number(params.parts)) : 1);
  const [cardId, setCardId] = useState<string | null>(params.card === '1' ? (cards[0]?.account.id ?? null) : null);
  const what = params.what?.trim() || null;
  // A question that opened the screen ("can I afford a 24k phone") opens the check straight away.
  const [affording, setAffording] = useState(!!params.amount);
  const [sheet, setSheet] = useState<'income' | 'accounts' | null>(null);
  useEffect(() => {
    if (params.card === '1' && cardId === null && cards[0]) setCardId(cards[0].account.id);
  }, [params.card, cardId, cards]);

  const result: AffordResult | null = useMemo(() => {
    if (!safe) return null;
    const minor = parseMoney(amountText, safe.currency);
    if (minor === null || minor <= 0) return null;
    const date = when ?? safe.today;
    const card = cardId ? (cards.find((c) => c.account.id === cardId) ?? null) : null;
    return checkAfford(safe, { amount: paise(minor), date, parts, paidOn: card ? cardPaidOn(date, card) : null, title: what ?? 'This purchase' });
  }, [safe, amountText, when, parts, cardId, cards, what]);

  if (!safe) return <View style={styles.screen} />;
  const f = safe.forecast;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <MoneyCard>
        <Text style={styles.heroLabel}>Safe to spend until {day(safe.until)}</Text>
        <Text style={[styles.heroValue, f.shortOn && { color: colors.heroDanger }]} numberOfLines={1} adjustsFontSizeToFit>
          {formatSummary(f.safe)}
        </Text>
        <Text style={styles.heroNote}>
          {f.shortOn
            ? `Your money runs short from ${day(f.shortOn)}, by up to ${formatSummary(-f.lowest.balance)}.`
            : `About ${formatSummary(f.perDay)} a day for ${daysUntil(safe)} ${daysUntil(safe) === 1 ? 'day' : 'days'}. This is a forecast, not a promise.`}
          {safe.income.late ? ` Your income hasn't come yet, so this expects it by ${day(safe.until)}.` : ''}
        </Text>
        <Chart forecast={f} after={result?.after ?? null} />
      </MoneyCard>

      <Button title="Can I afford it?" onPress={() => setAffording(true)} />
      {result && !affording && (
        <Card style={styles.padded}>
          <Verdict result={result} />
        </Card>
      )}

      <View style={styles.section}>
        <SectionTitle>How it's worked out</SectionTitle>
        <Card>
          <Line label={`Money now in ${safe.accounts.length === 1 ? safe.accounts[0]!.account.name : `${safe.accounts.length} accounts`}`} value={formatSummary(safe.input.start + safe.setAside)} first />
          {safe.setAside > 0 && <Line label="Set aside for goals" value={`− ${formatSummary(safe.setAside)}`} />}
          {f.days.flatMap((d) => d.items).map((item, i) => (
            <Line
              key={`${item.title}-${i}`}
              label={`${item.title}, ${day(item.date < safe.today ? safe.today : item.date)}`}
              value={`${item.kind === 'income' ? '+' : '−'} ${formatSummary(item.amount)}`}
            />
          ))}
          <Line
            label={safe.fromBudgets ? 'Left in this month’s budgets' : `Usual spending, ${formatSummary(safe.dailySpend)} a day`}
            value={f.spend > 0 ? `− ${formatSummary(f.spend)}` : safe.fromBudgets ? 'Nothing left' : formatSummary(0)}
            muted={f.spend === 0}
          />
          <Line label="Lowest point" value={formatSummary(f.lowest.balance)} strong />
        </Card>
        {safe.estimate && <Text style={styles.meta}>Accounts in other currencies use today's rate, so this is an estimate.</Text>}
        {safe.unconverted.length > 0 && (
          <Text style={styles.meta}>Left out until their exchange rate arrives: {safe.unconverted.map((b) => b.account.name).join(', ')}.</Text>
        )}
        {safe.fromBudgets && <Text style={styles.meta}>Bills that count against a budget are taken from it once, not twice.</Text>}
      </View>

      <View style={styles.section}>
        <SectionTitle>Settings</SectionTitle>
        <Card>
          <LinkRow icon="calendar" title="Income day" meta={incomeSummary(safe, settings)} first onPress={() => setSheet('income')} />
          <LinkRow icon="credit-card" title="Money to spend from" meta={spendingSummary(balances, settings.accounts)} onPress={() => setSheet('accounts')} />
          <LinkRow icon="target" title="Goals and yearly costs" meta="Set money aside for them on payday" onPress={() => router.push('/goals')} />
        </Card>
      </View>

      <Sheet visible={affording} onClose={() => setAffording(false)} title="Can I afford it?" tall>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          {what && <Text style={styles.rowTitle}>{what.charAt(0).toUpperCase() + what.slice(1)}</Text>}
          {params.by && BY_NOTE[params.by] && <Text style={styles.meta}>{BY_NOTE[params.by]}</Text>}
          <View style={styles.pair}>
            <View style={styles.grow}>
              <Text style={styles.label}>Amount</Text>
              <TextInput
                value={amountText}
                onChangeText={setAmountText}
                keyboardType="decimal-pad"
                placeholder="24000"
                placeholderTextColor={colors.placeholder}
                style={styles.input}
                accessibilityLabel="Amount"
                autoFocus={!amountText}
              />
            </View>
            <View style={styles.grow}>
              <DateField label="When" value={when ?? safe.today} min={safe.today} onChange={setWhen} />
            </View>
          </View>
          <Text style={styles.label}>How you pay</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.payRow} keyboardShouldPersistTaps="handled">
            <SmallChip label="In one go" selected={parts === 1 && cardId === null} onPress={() => (setParts(1), setCardId(null))} />
            {cards.map((c) => (
              <SmallChip key={c.account.id} label={c.account.name} selected={cardId === c.account.id && parts === 1} onPress={() => (setParts(1), setCardId(c.account.id))} />
            ))}
            {PART_CHOICES.map((n) => (
              <SmallChip key={n} label={`${n} parts`} selected={parts === n} onPress={() => (setParts(n), setCardId(null))} />
            ))}
            {parts > 1 && !PART_CHOICES.includes(parts) && <SmallChip label={`${parts} parts`} selected onPress={() => {}} />}
          </ScrollView>
          {parts > 1 && <Text style={styles.meta}>In {parts} equal monthly parts, the first on the day you pick.</Text>}
          {result ? <Verdict result={result} /> : <Text style={styles.meta}>Type an amount to check it against your forecast.</Text>}
          <Button title="Done" variant="secondary" onPress={() => setAffording(false)} />
        </ScrollView>
      </Sheet>

      <Sheet visible={sheet === 'income'} onClose={() => setSheet(null)} title="Income day">
        <IncomeDay safe={safe} onDone={() => setSheet(null)} />
      </Sheet>
      <Sheet visible={sheet === 'accounts'} onClose={() => setSheet(null)} title="Money to spend from">
        <SpendingAccounts balances={balances} chosen={settings.accounts} />
      </Sheet>
    </ScrollView>
  );
}

function Chart({ forecast, after }: { forecast: Forecast; after: Forecast | null }) {
  const colors = useColors();
  const base = forecast.days.map((d) => d.balance as number);
  const series = after
    ? [
        { values: base, color: colors.heroMuted, thickness: 2 },
        { values: after.days.map((d) => d.balance as number), color: after.shortOn ? colors.heroDanger : colors.heroAccent, thickness: 3 },
      ]
    : [{ values: base, color: colors.heroAccent, thickness: 3 }];
  return <LineChart series={[...series, { values: (after ?? forecast).days.map(() => 0), color: colors.heroMuted, thickness: 1 }]} height={72} label="Money day by day until the income day" />;
}

function Verdict({ result }: { result: AffordResult }) {
  const colors = useColors();
  const styles = useStyles();
  const v = result.verdict;
  const [title, color] =
    v.kind === 'short'
      ? ([`Short from ${day(v.on)}, by up to ${formatSummary(v.by)}`, colors.danger] as const)
      : v.kind === 'tight'
        ? ([`Tight: ${formatSummary(v.left)} left at the lowest point`, colors.warning] as const)
        : ([`Comfortable: ${formatSummary(v.left)} left at the lowest point`, colors.primary] as const);
  return (
    <View style={styles.verdict}>
      <Feather name={v.kind === 'comfortable' ? 'check-circle' : 'alert-circle'} size={18} color={color} />
      <View style={styles.grow}>
        <Text style={[styles.rowTitle, { color }]}>{title}</Text>
        <Text style={styles.meta}>
          {result.incomeUnknown
            ? `That's after ${day(result.until)}. Without your usual income this checks whether the money you have now covers it. Set your usual amount below to count it.`
            : `Checked up to ${day(result.until)}, with your bills and usual spending.`}
          {result.later.count > 0 ? ` Then ${result.later.count} more ${result.later.count === 1 ? 'part' : 'parts'}, ${formatSummary(result.later.amount)} in all.` : ''}
        </Text>
      </View>
    </View>
  );
}

function Line({ label, value, strong, muted, first }: { label: string; value: string; strong?: boolean; muted?: boolean; first?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.line, !first && styles.divided]}>
      <Text style={[styles.lineLabel, strong && styles.rowTitle]} numberOfLines={2}>
        {label}
      </Text>
      <Text style={[styles.lineValue, strong && styles.rowTitle, muted && styles.lineMuted]}>{value}</Text>
    </View>
  );
}

/** A small choice for the pay row, which scrolls sideways instead of wrapping. */
function SmallChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress} style={[styles.small, selected && styles.smallOn]}>
      <Text style={[styles.smallText, selected && styles.smallTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The income day in a few words, for its settings row. */
function incomeSummary(safe: SafeToSpend, settings: ReturnType<typeof useSafeSettings>): string {
  if (settings.irregular) return 'Not regular, so to the end of the month';
  if (safe.income.from === 'set') return `Around the ${ordinal(settings.day!)}, as you set it`;
  const guess = safe.income.guess;
  return guess ? `Looks like the ${ordinal(guess.day)}, from ${guess.payer}. Check it` : 'None found yet, so to the end of the month';
}

/** The accounts counted as money to spend, for their settings row. */
function spendingSummary(balances: AccountBalance[], chosen: string[] | null): string {
  const options = spendable(balances);
  const on = chosen ?? options.filter(isDefaultSpending).map((b) => b.account.id);
  const names = options.filter((b) => on.includes(b.account.id)).map((b) => b.account.name);
  return names.length === 0 ? 'None picked' : names.join(', ');
}

const spendable = (balances: AccountBalance[]) => balances.filter((b) => !b.liability && ['bank', 'cash', 'wallet', 'custom'].includes(b.account.type));

/** Where the income day comes from, and changing it. */
function IncomeDay({ safe, onDone }: { safe: SafeToSpend; onDone: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const settings = useSafeSettings();
  const [editing, setEditing] = useState(false);
  const [dayText, setDayText] = useState(String(settings.day ?? safe.income.guess?.day ?? ''));
  const [amountText, setAmountText] = useState(settings.amount !== null ? String(settings.amount / 100) : '');
  const [error, setError] = useState<string | null>(null);
  const guess = safe.income.guess;

  async function save(change: Parameters<typeof setSafeSettings>[0]) {
    setError(null);
    try {
      await setSafeSettings(change);
      setEditing(false);
      onDone();
    } catch {
      setError('Couldn’t save that. Check your connection and try again.');
    }
  }

  const said =
    settings.irregular
      ? 'Your income isn’t regular, so this runs to the end of the month.'
      : safe.income.from === 'set'
        ? `Income around the ${ordinal(settings.day!)} of each month, as you set it.`
        : guess
          ? `Looks like income from ${guess.payer} around the ${ordinal(guess.day)}, ${formatSummary(guess.amount)}.`
          : 'No regular income found yet, so this runs to the end of the month.';

  return (
    <View style={styles.gap}>
        <Text style={styles.body}>{said}</Text>
        {!editing ? (
          <Chips>
            {safe.income.from === 'detected' && guess && <Chip label="That's right" selected={false} onPress={() => save({ day: guess.day, irregular: false })} />}
            <Chip label="Set the day" selected={false} onPress={() => setEditing(true)} />
            <Chip label="My income isn't regular" selected={settings.irregular} onPress={() => save({ irregular: !settings.irregular })} />
          </Chips>
        ) : (
          <View style={styles.gap}>
            <Text style={styles.label}>Day of the month (1 to 31)</Text>
            <TextInput value={dayText} onChangeText={setDayText} keyboardType="number-pad" style={styles.input} accessibilityLabel="Day of the month" />
            <Text style={styles.label}>Usual amount (optional, to check purchases after it)</Text>
            <TextInput value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" style={styles.input} accessibilityLabel="Usual amount" placeholderTextColor={colors.muted} />
            <Button
              title="Save"
              onPress={() => {
                const d = Number(dayText);
                if (!Number.isInteger(d) || d < 1 || d > 31) return setError('Pick a day from 1 to 31.');
                const minor = amountText.trim() ? parseMoney(amountText, safe.currency) : null;
                if (amountText.trim() && (minor === null || minor <= 0)) return setError('Enter the amount as a number.');
                void save({ day: d, amount: minor, irregular: false });
              }}
            />
          </View>
        )}
        {error && <ErrorText>{error}</ErrorText>}
    </View>
  );
}

/** Which accounts count as money to spend. */
function SpendingAccounts({ balances, chosen }: { balances: AccountBalance[]; chosen: string[] | null }) {
  const styles = useStyles();
  const [error, setError] = useState<string | null>(null);
  const options = spendable(balances);
  const on = new Set(chosen ?? options.filter(isDefaultSpending).map((b) => b.account.id));
  async function toggle(id: string) {
    const next = new Set(on);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setError(null);
    await setSafeSettings({ accounts: [...next] }).catch(() => setError('Couldn’t save that. Check your connection and try again.'));
  }
  if (options.length === 0) return null;
  return (
    <View style={styles.gap}>
        <Chips>
          {options.map((b) => (
            <Chip key={b.account.id} label={b.account.name} selected={on.has(b.account.id)} onPress={() => void toggle(b.account.id)} />
          ))}
        </Chips>
        <Text style={styles.meta}>Cards aren't counted here: their bills are, on the day they're due.</Text>
        {error && <ErrorText>{error}</ErrorText>}
    </View>
  );
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 48, gap: 16 },
  section: { gap: 8 },
  padded: { padding: 14 },
  sheetBody: { gap: 12, paddingBottom: 8 },
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-end' },
  payRow: { gap: 8, paddingRight: 8 },
  heroLabel: { fontSize: 13, fontWeight: '500', color: colors.heroMuted },
  heroValue: { fontSize: 40, fontWeight: '700', color: colors.heroText, letterSpacing: -1, ...figures },
  heroNote: { fontSize: 13, color: colors.heroMuted, lineHeight: 19 },
  gap: { gap: 10 },
  grow: { flex: 1 },
  label: { fontSize: 13, fontWeight: '500', color: colors.secondary },
  body: { fontSize: 14, color: colors.text, lineHeight: 20 },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
    ...figures,
  },
  verdict: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingTop: 4 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 14, paddingVertical: 10 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  lineLabel: { flex: 1, fontSize: 14, color: colors.secondary },
  lineValue: { fontSize: 14, fontWeight: '500', color: colors.text, ...figures },
  lineMuted: { color: colors.muted, fontWeight: '400' },
  small: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.subtle },
  smallOn: { backgroundColor: colors.ink },
  smallText: { fontSize: 13, fontWeight: '500', color: colors.text },
  smallTextOn: { color: colors.onInk, fontWeight: '600' },
}));
