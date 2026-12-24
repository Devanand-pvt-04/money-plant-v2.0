import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { dateKey, DEFAULT_CURRENCY, formatMoney, paise, parseMoney } from '@money-plant/core';
import { AccountPicker, accountIcon, accountLabel } from '@/components/account-picker';
import { CategoryIcon } from '@/components/category-icon';
import { CategoryPicker } from '@/components/category-picker';
import { useAiOn } from '@/components/explain-card';
import { pickDateTime } from '@/components/date-fields';
import { formatAmount, formatWhen } from '@/components/format';
import { KeyboardGap, useKeyboard } from '@/components/keyboard';
import { Keypad, keypadDisplay as display, toMinor } from '@/components/keypad';
import { PeopleSheet } from '@/components/people-sheet';
import { Button, ErrorText, Initial, radius, useColors, makeStyles } from '@/components/ui';
import { flatten, listCategories, type CategoryNode } from '@/lib/categories';
import { addManualEntry, addManualTransfer } from '@/lib/entries';
import { homeCurrency } from '@/lib/home-currency';
import type { AccountBalance } from '@/lib/ledger';
import { listPeople, type Person } from '@/lib/people';
import { quickAddDefaults, rememberAccount, type QuickAddDefaults } from '@/lib/quick-add';
import { createItem, listItems } from '@/lib/shared';
import { syncNow } from '@/lib/sync';
import { readTypedLine, type TypedEntry } from '@/lib/type-it';
import { affordParams, readAffordQuestion } from '@/lib/afford-question';
import { isAffordQuestion } from '@money-plant/core';

type Mode = 'debit' | 'credit' | 'transfer';
const MODE_LABELS: Record<Mode, string> = { debit: 'Spent', credit: 'Received', transfer: 'Transfer' };

/**
 * CAP-7: a spend, money in or a transfer in three taps: the amount, then
 * Save. The category, accounts and time start from smart defaults and each
 * opens its own picker (NAV-2). Spending offers the spending and not-spending
 * categories; money in offers income. A spend someone else paid for picks
 * them in the From list: it saves as a share the user owes them (decision
 * 0040, SPL-2). The Got button on the Quick add widget opens it as money in
 * (decision 0036). "Type it" (AI-1, decision 0051) fills the same form from a
 * line like "450 lunch with Gobal, split half": the phone reads what it can,
 * AI only the rest, and the user still checks it and taps Save.
 */
export default function QuickAdd() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // While the note is typed, the phone's keyboard takes the keypad's place.
  const typing = useKeyboard().height > 0;
  const [defaults, setDefaults] = useState<QuickAddDefaults | null>(null);
  const [tree, setTree] = useState<CategoryNode[]>([]);
  // Review's balance fixes open it on an account, dated at the bank's balance (decision 0024).
  const params = useLocalSearchParams<{ mode?: string; account?: string; at?: string }>();
  const [mode, setMode] = useState<Mode>(() => (params.mode === 'credit' ? 'credit' : 'debit'));
  const [text, setText] = useState('');
  const [category, setCategory] = useState<CategoryNode | null>(null);
  const [from, setFrom] = useState<AccountBalance | null>(null);
  const [to, setTo] = useState<AccountBalance | null>(null);
  const [when, setWhen] = useState(() => (params.at && !Number.isNaN(Date.parse(params.at)) ? params.at : new Date().toISOString()));
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState<'category' | 'from' | 'to' | 'payer' | null>(null);
  // Someone else paid (decision 0040): the spend is a share owed to them, not an account's.
  const [payer, setPayer] = useState<Person | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [recent, setRecent] = useState<Map<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // LED-11: between accounts in different currencies, what arrived, typed in the to account's currency.
  const [receivedText, setReceivedText] = useState('');
  // AI-1: the typed line, null while the "Type it" box is closed.
  const [line, setLine] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  // A typed "split with Gobal": the split screen opens after Save, on the new entry.
  const [splitWith, setSplitWith] = useState<string | null>(null);
  const aiOn = useAiOn();

  useEffect(() => {
    Promise.all([quickAddDefaults(), listCategories()]).then(([d, t]) => {
      setDefaults(d);
      setTree(t);
      const account = d.accounts.find((b) => b.account.id === (params.account ?? d.accountId)) ?? d.accounts.find((b) => b.account.id === d.accountId) ?? null;
      setFrom(account);
      setTo(d.accounts.find((b) => b.account.id !== account?.account.id && b.account.type === 'cash') ?? d.accounts.find((b) => b.account.id !== account?.account.id) ?? null);
      setCategory(d.suggestions[mode === 'credit' ? 'credit' : 'debit'][0] ?? null);
    }, () => {});
    // Only the mode the screen opened in picks the first category.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!defaults) return <View style={styles.screen} />;

  async function openPayers() {
    setPicking('payer');
    try {
      const [all, items] = await Promise.all([listPeople(), listItems()]);
      const latest = new Map<string, string>();
      for (const v of items) if (v.personId && (latest.get(v.personId) ?? '') < v.occurredOn) latest.set(v.personId, v.occurredOn);
      setPeople(all);
      setRecent(latest);
    } catch {
      // The sheet still lets the user add someone by name.
    }
  }

  // Amounts are in the from account's currency (ACC-12); a share someone else paid is in the home currency.
  const paidBy = mode === 'debit' ? payer : null;
  const currency = paidBy ? homeCurrency() : (from?.account.currency ?? DEFAULT_CURRENCY);
  const amount = toMinor(text, currency);
  const transfer = mode === 'transfer';
  const crossCurrency = transfer && to !== null && from !== null && to.account.currency !== from.account.currency;
  const toCurrency = to?.account.currency ?? currency;
  const received = crossCurrency ? parseMoney(receivedText.trim() || '0', toCurrency) : null;
  const ready =
    amount > 0 &&
    (from !== null || paidBy !== null) &&
    (transfer ? from !== null && to !== null && to.account.id !== from.account.id && (!crossCurrency || (received ?? 0) > 0) : category !== null);
  const suggestions = transfer ? [] : defaults.suggestions[mode];
  const hint = !transfer && category?.id === suggestions[0]?.id ? defaults.hint[mode] : null;
  const categoryName = category ? (category.parent ? `${category.parent.name} › ${category.name}` : category.name) : null;

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    if (next !== 'transfer') setCategory(defaults!.suggestions[next][0] ?? null);
  }

  async function readLine() {
    const typed = line?.trim();
    if (!typed || reading) return;
    setReading(true);
    setError(null);
    try {
      // HOME-6: "afford 24000 phone" checks the forecast instead of adding an entry.
      if (isAffordQuestion(typed)) {
        const draft = await readAffordQuestion(typed);
        router.replace({ pathname: '/safe-to-spend', params: affordParams(draft) });
        return;
      }
      await apply(await readTypedLine(typed, defaults!.accounts));
    } catch {
      setReadNote("Couldn't read that. Fill in the form instead.");
    } finally {
      setReading(false);
    }
  }

  async function apply(entry: TypedEntry) {
    const nextMode: Mode = entry.direction === 'credit' ? 'credit' : 'debit';
    setMode(nextMode);
    if (entry.amountText) setText(entry.amountText);
    const all = flatten(tree);
    const picked = all.find((c) => c.id === entry.categoryId);
    const fits = picked && (nextMode === 'credit' ? picked.flow === 'income' : picked.flow !== 'income');
    setCategory(fits ? picked : (defaults!.suggestions[nextMode][0] ?? null));
    const account = defaults!.accounts.find((b) => b.account.id === entry.accountId);
    if (account) setFrom(account);
    if (entry.date) {
      // The time of day stays now's; only the day changes.
      const at = new Date();
      const [y, m, d] = entry.date.split('-').map(Number);
      at.setFullYear(y!, m! - 1, d!);
      setWhen(at.toISOString());
    }
    setNote(entry.note.slice(0, 200) || null);
    const everyone = entry.paidById || entry.peopleIds.length > 0 ? await listPeople() : [];
    setPayer(nextMode === 'debit' ? (everyone.find((p) => p.account.id === entry.paidById) ?? null) : null);
    setSplitWith(nextMode === 'debit' && !entry.paidById && entry.split ? (entry.peopleIds[0] ?? null) : null);
    setReadNote(
      entry.by === 'ai'
        ? 'Filled in, partly by AI. Check it, then Save.'
        : entry.by === 'phone-limit'
          ? "Filled in what the phone could read. AI's limit of 30 typed lines a day is used up."
          : entry.by === 'phone-no-answer'
            ? "Filled in what the phone could read; AI didn't answer. Check it, then Save."
            : 'Filled in. Check it, then Save.',
    );
    setLine(null);
  }

  async function save() {
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      if (paidBy) {
        await createItem(
          { personId: paidBy.account.id, kind: 'share', flow: 'to_me', amount: paise(amount), occurredOn: dateKey(new Date(when)), reason: note?.trim() || null },
          { categoryId: category!.id },
        );
      } else if (transfer) {
        await addManualTransfer({
          fromId: from!.account.id,
          toId: to!.account.id,
          amount: paise(amount),
          ...(crossCurrency ? { received: paise(received ?? 0) } : {}),
          note,
          occurredAt: when,
        });
      } else {
        const id = await addManualEntry({ direction: mode, amount: paise(amount), accountId: from!.account.id, categoryId: category!.id, note, occurredAt: when });
        await rememberAccount(from!.account.id);
        if (mode === 'debit' && splitWith) {
          syncNow().catch(() => {});
          router.replace(`/split?from=${id}&person=${splitWith}`);
          return;
        }
      }
    } catch (e) {
      setSaving(false);
      return setError(e instanceof Error ? e.message : "Couldn't save the entry on this phone. Try again.");
    }
    // Saved on the phone; sync in the background and go back right away.
    syncNow().catch(() => {});
    router.back();
  }

  if (defaults.accounts.length === 0) {
    return (
      <View style={[styles.screen, styles.empty, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.emptyTitle}>Add an account first</Text>
        <Text style={styles.hint}>Quick add needs somewhere to take the money from, like Cash or a bank account.</Text>
        <Button title="Add account" onPress={() => router.replace('/add-account')} />
      </View>
    );
  }

  const payerFirst = paidBy ? (paidBy.account.name.trim().split(/\s+/)[0] ?? paidBy.account.name) : '';
  const payerTile = paidBy && (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Paid by ${paidBy.account.name}`}
      onPress={() => setPicking('from')}
      style={({ pressed }) => [styles.tile, styles.tileOn, pressed && styles.pressed]}
    >
      <Initial name={paidBy.account.name} size={26} />
      <View style={styles.tileText}>
        <Text style={styles.tileLabel}>Paid by</Text>
        <Text style={styles.tileValue} numberOfLines={1}>
          {paidBy.account.name}
        </Text>
      </View>
    </Pressable>
  );

  const accountTile = (label: string, account: AccountBalance | null, which: 'from' | 'to') => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${account ? accountLabel(account.account) : 'pick an account'}`}
      onPress={() => setPicking(which)}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
    >
      <Feather name={account ? accountIcon(account.account.type) : 'plus'} size={18} color={colors.muted} />
      <View style={styles.tileText}>
        <Text style={styles.tileLabel}>{label}</Text>
        <Text style={styles.tileValue} numberOfLines={1}>
          {account ? accountLabel(account.account) : 'Pick'}
        </Text>
      </View>
    </Pressable>
  );

  const whenTile = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`When: ${formatWhen(when)}`}
      onPress={() => pickDateTime(when, setWhen)}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
    >
      <Feather name="calendar" size={18} color={colors.muted} />
      <View style={styles.tileText}>
        <Text style={styles.tileLabel}>When</Text>
        <Text style={styles.tileValue} numberOfLines={1}>
          {formatWhen(when)}
        </Text>
      </View>
    </Pressable>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.top}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={() => router.back()} style={styles.close}>
          <Feather name="x" size={22} color={colors.text} />
        </Pressable>
        <View style={styles.segment}>
          {(['debit', 'credit', 'transfer'] as const).map((m) => (
            <Pressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ selected: mode === m }}
              onPress={() => switchMode(m)}
              style={[styles.segmentItem, mode === m && styles.segmentOn]}
            >
              <Text style={[styles.segmentText, mode === m && styles.segmentTextOn]}>{MODE_LABELS[m]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.close} />
      </View>

      {line === null ? (
        !reading && (
          <Pressable accessibilityRole="button" onPress={() => setLine('')} style={styles.typePill}>
            <Feather name="edit-3" size={14} color={colors.primary} />
            <Text style={styles.typePillText}>Type it instead</Text>
          </Pressable>
        )
      ) : (
        <View style={styles.typeRow}>
          <TextInput
            value={line}
            onChangeText={setLine}
            placeholder="450 lunch with Gobal, split half"
            placeholderTextColor={colors.placeholder}
            style={styles.typeInput}
            maxLength={200}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void readLine()}
            accessibilityLabel="Type the entry"
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Fill in the form" hitSlop={8} onPress={() => void readLine()} style={styles.typeGo}>
            <Feather name="arrow-right" size={18} color={colors.surface} />
          </Pressable>
        </View>
      )}
      {line !== null && !reading && aiOn && <Text style={styles.readNote}>Your phone reads it first. Words it can't place may go to AI, without your people's or accounts' names.</Text>}
      {reading && <Text style={styles.readNote}>Reading it…</Text>}
      {!reading && readNote && <Text style={styles.readNote}>{readNote}</Text>}

      <View style={styles.amountBox}>
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.amount, amount === 0 && styles.amountEmpty, mode === 'credit' && amount > 0 && styles.amountIn]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {display(text, currency)}
        </Text>
        {note === null ? (
          <Pressable accessibilityRole="button" onPress={() => setNote('')} style={styles.notePill}>
            <Text style={styles.notePillText}>Add a note</Text>
          </Pressable>
        ) : (
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What was it for?"
            placeholderTextColor={colors.placeholder}
            style={styles.noteInput}
            maxLength={200}
            autoFocus
            returnKeyType="done"
            onBlur={() => !note.trim() && setNote(null)}
          />
        )}
        {crossCurrency && (
          <View style={styles.received}>
            <Text style={styles.tileLabel}>Arrived in {to!.account.name}</Text>
            <TextInput
              value={receivedText}
              onChangeText={setReceivedText}
              placeholder={`Amount in ${toCurrency}`}
              placeholderTextColor={colors.placeholder}
              keyboardType="decimal-pad"
              style={styles.noteInput}
              accessibilityLabel={`Amount that arrived, in ${toCurrency}`}
            />
            {received !== null && received > 0 && amount > 0 && (
              <Text style={styles.hint}>
                {formatMoney(amount, currency)} for {formatMoney(received, toCurrency)}
              </Text>
            )}
          </View>
        )}
        {transfer && <Text style={styles.hint}>A transfer between your own accounts isn't spending.</Text>}
        {error && <ErrorText>{error}</ErrorText>}
      </View>

      <View style={styles.pickers}>
        {!transfer && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Category: ${categoryName ?? 'pick one'}`}
            onPress={() => setPicking('category')}
            style={({ pressed }) => [styles.categoryRow, pressed && styles.pressed]}
          >
            <CategoryIcon category={category} size={32} />
            <View style={styles.tileText}>
              <Text style={styles.categoryName} numberOfLines={1}>
                {categoryName ?? 'Pick a category'}
              </Text>
              {hint && (
                <Text style={styles.tileLabel} numberOfLines={1}>
                  {hint}
                </Text>
              )}
            </View>
            <Feather name="chevron-down" size={18} color={colors.muted} />
          </Pressable>
        )}
        <View style={styles.tiles}>
          {payerTile || accountTile(mode === 'credit' ? 'Into' : 'From', from, 'from')}
          {transfer ? accountTile('To', to, 'to') : whenTile}
        </View>
        {transfer && whenTile}
        {splitWith && mode === 'debit' && !paidBy && <Text style={styles.hint}>After Save, the split screen opens to share it.</Text>}
        {paidBy && (
          <Text style={styles.hint}>Counts as your spending. You'll owe {payerFirst} this; no account of yours changes until you pay them back.</Text>
        )}
      </View>

      {!typing && <Keypad currency={currency} onChange={setText} />}

      <View style={styles.save}>
        <Button
          title={amount > 0 ? (paidBy ? `Save: you'll owe ${payerFirst} ${formatAmount(amount, currency)}` : `Save ${display(text, currency)}`) : 'Save'}
          onPress={() => void save()}
          disabled={!ready}
          loading={saving}
        />
      </View>
      <KeyboardGap />

      <CategoryPicker
        visible={picking === 'category'}
        categories={tree.filter((c) => (mode === 'credit' ? c.flow === 'income' : c.flow !== 'income'))}
        onPick={(c) => {
          setPicking(null);
          setCategory(c);
        }}
        onClose={() => setPicking(null)}
      />
      <AccountPicker
        visible={picking === 'from' || picking === 'to'}
        title={picking === 'to' ? 'To' : mode === 'credit' ? 'Into' : 'From'}
        accounts={defaults.accounts}
        exclude={transfer ? [(picking === 'to' ? from : to)?.account.id ?? ''] : []}
        lead={picking === 'from' && mode === 'debit' ? { icon: 'users', label: 'Someone else paid', meta: 'You owe them your part', onPress: () => void openPayers() } : undefined}
        onPick={(account) => {
          if (picking === 'to') setTo(account);
          else {
            setFrom(account);
            setPayer(null);
          }
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
      <PeopleSheet
        visible={picking === 'payer'}
        onClose={() => setPicking(null)}
        people={people}
        recent={recent}
        selected={payer ? [payer.account.id] : []}
        onToggle={(id) => {
          setPayer(people.find((p) => p.account.id === id) ?? null);
          setPicking(null);
        }}
        onCreated={async (id) => {
          const all = await listPeople();
          setPeople(all);
          setPayer(all.find((p) => p.account.id === id) ?? null);
          setPicking(null);
        }}
      />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  empty: { paddingHorizontal: 24, gap: 12, justifyContent: 'center' },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: colors.text },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  segment: { flex: 1, flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: radius.pill, padding: 3 },
  segmentItem: { flex: 1, minHeight: 38, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.ink },
  segmentText: { fontSize: 14, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.onInk },
  amountBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 10 },
  amount: { fontSize: 56, fontWeight: '700', letterSpacing: -1.5, color: colors.text, fontVariant: ['tabular-nums'] },
  amountEmpty: { color: colors.placeholder },
  amountIn: { color: colors.primary },
  typePill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 6, minHeight: 36, marginTop: 12, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.primarySurface },
  typePillText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, marginHorizontal: 16 },
  typeInput: { flex: 1, minHeight: 48, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, fontSize: 15 },
  typeGo: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  readNote: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 6, marginHorizontal: 16 },
  notePill: { minHeight: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.subtle, justifyContent: 'center' },
  notePillText: { fontSize: 13, color: colors.secondary },
  noteInput: {
    minWidth: 200,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.subtle,
    fontSize: 14,
    color: colors.text,
    textAlign: 'center',
  },
  received: { alignItems: 'center', gap: 6 },
  hint: { fontSize: 13, color: colors.muted, textAlign: 'center', lineHeight: 19 },
  pickers: { gap: 8, paddingHorizontal: 16, paddingBottom: 4 },
  pressed: { backgroundColor: colors.pressed },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  categoryName: { fontSize: 15, fontWeight: '600', color: colors.text },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tileOn: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  tileText: { flex: 1, gap: 1 },
  tileLabel: { fontSize: 11, color: colors.muted },
  tileValue: { fontSize: 14, fontWeight: '600', color: colors.text },
  save: { paddingHorizontal: 16, paddingTop: 8 },
}));
