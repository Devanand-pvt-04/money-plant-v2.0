import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { addDays, dateKey, formatMoney, paise, parseMoney, type CurrencyCode, type DateKey, type GoalKind } from '@money-plant/core';
import { Text } from '@/components/text';
import { AccountPicker } from '@/components/account-picker';
import { DateField } from '@/components/date-field';
import { formatAmount, formatDate } from '@/components/format';
import { Sheet } from '@/components/sheet';
import { Button, Card, Chip, Chips, ProgressBar, figures, radius, useColors, makeStyles } from '@/components/ui';
import { toError } from '@/lib/errors';
import { deleteGoal, listGoals, saveGoal, setGoalPaused, usedGoalMoney, type GoalView } from '@/lib/goals';
import { homeCurrency } from '@/lib/home-currency';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { useLedger } from '@/lib/use-ledger';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Draft {
  id: string | null;
  name: string;
  kind: GoalKind;
  amount: string;
  dueOn: DateKey;
  dueMonth: number;
  dueDay: string;
  account: AccountBalance | null;
}

const blank = (): Draft => ({ id: null, name: '', kind: 'goal', amount: '', dueOn: addDays(dateKey(new Date()), 90), dueMonth: new Date().getMonth() + 1, dueDay: '1', account: null });

/**
 * BUD-7 (decision 0064): goals ("Goa trip by March") and yearly costs ("Car
 * insurance every August"), each with how much to set aside a month. Set-asides
 * only label money; the payday plan suggests them when income arrives.
 */
export default function Goals() {
  const styles = useStyles();
  const colors = useColors();
  const { data: views } = useLedger<GoalView[] | null>(listGoals, null, 'goals');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [balances, setBalances] = useState<AccountBalance[]>([]);
  const [picking, setPicking] = useState(false);
  const fail = (e: unknown) => Alert.alert("Couldn't save it", toError(e).message);
  const money = (amount: number) => formatAmount(amount, homeCurrency());

  async function edit(view: GoalView | null) {
    const accounts = await listAccountBalances();
    setBalances(accounts.filter((b) => !b.liability));
    if (!view) return setDraft(blank());
    const g = view.goal;
    setDraft({
      id: g.id,
      name: g.name,
      kind: g.kind,
      amount: formatMoney(g.targetPaise, g.currency as CurrencyCode, { symbol: false }),
      dueOn: g.dueOn ?? blank().dueOn,
      dueMonth: g.dueMonth ?? 1,
      dueDay: String(g.dueDay ?? 1),
      account: accounts.find((b) => b.account.id === g.accountId) ?? null,
    });
  }

  async function save() {
    if (!draft) return;
    const target = parseMoney(draft.amount, homeCurrency());
    const day = Math.min(31, Math.max(1, Number(draft.dueDay) || 1));
    try {
      await saveGoal(draft.id, {
        name: draft.name,
        kind: draft.kind,
        target: paise(target ?? 0),
        dueOn: draft.kind === 'goal' ? draft.dueOn : null,
        dueMonth: draft.kind === 'yearly' ? draft.dueMonth : null,
        dueDay: draft.kind === 'yearly' ? day : null,
        accountId: draft.account?.account.id ?? null,
      });
      setDraft(null);
    } catch (e) {
      fail(e);
    }
  }

  function more(view: GoalView) {
    Alert.alert(view.goal.name, undefined, [
      { text: 'Cancel', style: 'cancel' },
      ...(!view.input.linked && view.input.progress > 0
        ? [{ text: view.goal.kind === 'yearly' ? 'Paid it, start again' : 'Used the money', onPress: () => void usedGoalMoney(view).catch(fail) }]
        : []),
      { text: view.input.paused ? 'Resume' : 'Pause', onPress: () => void setGoalPaused(view.goal.id, !view.input.paused).catch(fail) },
      {
        text: 'Delete',
        style: 'destructive' as const,
        onPress: () => void deleteGoal(view.goal.id).catch(fail),
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.intro}>
        Save toward something, or for a bill that comes once a year. On payday Money Plant suggests what to set aside. Set-aside money stays in your account; safe to spend leaves it out.
      </Text>
      {views && views.length === 0 && (
        <Card style={styles.padded}>
          <Text style={styles.title}>No goals yet</Text>
          <Text style={styles.meta}>For example: Goa trip, {money(4_000_000)} by March. Or car insurance, {money(1_800_000)} every August.</Text>
        </Card>
      )}
      {views?.map((v) => {
        const share = v.input.target > 0 ? Math.min(1, v.input.progress / v.input.target) : 0;
        const s = v.status;
        return (
          <Card key={v.goal.id} style={styles.padded}>
            <Pressable accessibilityRole="button" onPress={() => void edit(v)} onLongPress={() => more(v)} style={styles.goalHead}>
              <View style={styles.grow}>
                <Text style={styles.title}>{v.goal.name}</Text>
                <Text style={styles.meta}>
                  {v.goal.kind === 'yearly' ? `Every ${MONTHS[(v.goal.dueMonth ?? 1) - 1]}` : 'By'} {s.due ? formatDate(`${s.due}T12:00:00`) : ''}
                  {v.accountName ? ` · in ${v.accountName}` : ''}
                  {v.input.paused ? ' · Paused' : ''}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`More for ${v.goal.name}`} hitSlop={10} onPress={() => more(v)}>
                <Feather name="more-vertical" size={18} color={colors.secondary} />
              </Pressable>
            </Pressable>
            <ProgressBar value={share} status={s.behind > 0 ? 'pace' : 'ok'} />
            <Text style={[styles.meta, figures]}>
              {money(v.input.progress)} of {money(v.input.target)}
              {s.reached ? ' · Reached' : s.overdue ? ' · Date passed: pick a new one' : s.monthly > 0 ? ` · ${money(s.monthly)} a month` : ''}
              {s.behind > 0 && !s.reached ? ` · ${money(s.behind)} behind` : ''}
            </Text>
          </Card>
        );
      })}
      <Button title="Add a goal or yearly cost" onPress={() => void edit(null)} />
      {views && views.length > 0 && <Button title="Plan this month" variant="secondary" onPress={() => router.push('/payday')} />}

      <Sheet visible={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? 'Change goal' : 'New goal'} tall>
        {draft && (
          <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
            <Chips>
              <Chip label="By a date" selected={draft.kind === 'goal'} onPress={() => setDraft({ ...draft, kind: 'goal' })} />
              <Chip label="Every year" selected={draft.kind === 'yearly'} onPress={() => setDraft({ ...draft, kind: 'yearly' })} />
            </Chips>
            <Text style={styles.label}>Name</Text>
            <TextInput
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
              placeholder={draft.kind === 'goal' ? 'Goa trip' : 'Car insurance'}
              placeholderTextColor={colors.placeholder}
              maxLength={80}
              style={styles.input}
              accessibilityLabel="Name"
            />
            <Text style={styles.label}>{draft.kind === 'goal' ? 'How much' : 'How much each year'}</Text>
            <TextInput
              value={draft.amount}
              onChangeText={(amount) => setDraft({ ...draft, amount })}
              keyboardType="decimal-pad"
              placeholder="40000"
              placeholderTextColor={colors.placeholder}
              style={styles.input}
              accessibilityLabel="Amount"
            />
            {draft.kind === 'goal' ? (
              <DateField label="Need it by" value={draft.dueOn} min={addDays(dateKey(new Date()), 1)} onChange={(dueOn) => setDraft({ ...draft, dueOn })} />
            ) : (
              <>
                <Text style={styles.label}>Due in</Text>
                <Chips>
                  {MONTHS.map((m, i) => (
                    <Chip key={m} label={m} selected={draft.dueMonth === i + 1} onPress={() => setDraft({ ...draft, dueMonth: i + 1 })} />
                  ))}
                </Chips>
                <Text style={styles.label}>On day</Text>
                <TextInput
                  value={draft.dueDay}
                  onChangeText={(dueDay) => setDraft({ ...draft, dueDay: dueDay.replace(/\D/g, '').slice(0, 2) })}
                  keyboardType="number-pad"
                  style={[styles.input, styles.short]}
                  accessibilityLabel="Day of the month"
                />
              </>
            )}
            <Text style={styles.label}>Where the money is kept</Text>
            <Pressable accessibilityRole="button" onPress={() => setPicking(true)} style={styles.input}>
              <Text style={styles.value}>{draft.account ? draft.account.account.name : 'Set aside in my spending money'}</Text>
            </Pressable>
            <Text style={styles.meta}>
              {draft.account
                ? 'Progress is this account’s balance. Move money into it yourself.'
                : 'Money set aside stays in your account, labelled for this goal.'}
            </Text>
            <Button title="Save" onPress={() => void save()} />
          </ScrollView>
        )}
      </Sheet>
      <AccountPicker
        visible={picking}
        title="Where the money is kept"
        accounts={balances}
        lead={{ icon: 'tag', label: 'In my spending money', meta: 'Set aside, nothing moves', onPress: () => {
          setPicking(false);
          if (draft) setDraft({ ...draft, account: null });
        } }}
        onPick={(account) => {
          setPicking(false);
          if (draft) setDraft({ ...draft, account });
        }}
        onClose={() => setPicking(false)}
      />
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  intro: { fontSize: 14, color: colors.secondary, lineHeight: 20 },
  padded: { padding: 16, gap: 8 },
  goalHead: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  grow: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
  sheet: { gap: 10, paddingBottom: 24 },
  label: { fontSize: 13, color: colors.muted, marginTop: 4 },
  input: {
    minHeight: 48,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    justifyContent: 'center',
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  short: { width: 80 },
  value: { fontSize: 16, color: colors.text },
}));
