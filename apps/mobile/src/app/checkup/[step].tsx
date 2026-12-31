import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { CHECKUP_AIMS, EMERGENCY_MONTH_CHOICES, STEP_ORDER, addMonthsToDate, dateKey, isEssential, monthlyFor, paise, type StepKey } from '@money-plant/core';
import { formatDate, formatMonth } from '@/components/format';
import { Button, Card, Chip, Chips, ErrorText, MoneyCard, ProgressBar, SectionTitle, figures, makeStyles, useColors } from '@/components/ui';
import { setEveryMonthBudget } from '@/lib/budgets';
import { isReadyByDefault, loadCheckup, makeEmergencyGoal, setCheckupSettings, useCheckupSettings, type CheckupSettings, type CheckupView } from '@/lib/checkup';
import { STEP_TITLES, checkupMoney as money, checkupPct as pct, monthsText, stepLine } from '@/lib/checkup-words';
import { useLedger } from '@/lib/use-ledger';

/** NW-8 (decision 0065): one step's workings, every number with the rows that make it. */
export default function CheckupStepScreen() {
  const styles = useStyles();
  const { step: raw } = useLocalSearchParams<{ step: string }>();
  const step = (STEP_ORDER as readonly string[]).includes(raw ?? '') ? (raw as StepKey) : 'safety';
  const settings = useCheckupSettings();
  const { data } = useLedger<CheckupView | null>(() => loadCheckup(undefined, settings), null, `checkup-step:${JSON.stringify(settings)}`);
  if (!data) return <ScrollView contentContainerStyle={styles.container} />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{STEP_TITLES[step]}</Text>
      <Text style={styles.meta}>{stepLine(step, data.checkup)}</Text>
      {step === 'bills' && <BillsWorkings view={data} />}
      {step === 'safety' && <SafetyWorkings view={data} settings={settings} />}
      {step === 'debt' && <DebtWorkings view={data} />}
      {step === 'spending' && <SpendingWorkings view={data} />}
      {step === 'growing' && <GrowingWorkings view={data} />}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Shared rows

function Row(props: { label: string; value?: string; note?: string; strong?: boolean; tone?: 'minus' | 'warning'; first?: boolean; onPress?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const body = (
    <>
      <View style={styles.grow}>
        <Text style={[styles.body, props.strong && styles.strong]}>{props.label}</Text>
        {props.note ? <Text style={styles.meta}>{props.note}</Text> : null}
      </View>
      {props.value ? <Text style={[styles.value, props.strong && styles.strong, props.tone === 'warning' && { color: colors.warning }]}>{props.value}</Text> : null}
      {props.onPress && <Feather name="chevron-right" size={16} color={colors.muted} />}
    </>
  );
  const style = [styles.row, !props.first && styles.divided];
  return props.onPress ? (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={({ pressed }) => [...style, pressed && styles.pressed]}>
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

function Aim({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.aim}>{children}</Text>;
}

function useSave() {
  const [error, setError] = useState<string | null>(null);
  const save = (change: Partial<CheckupSettings>) => {
    setError(null);
    setCheckupSettings(change).catch(() => setError("Couldn't save. Check your connection and try again."));
  };
  return { error, save };
}

// ---------------------------------------------------------------------------
// Step 1

function BillsWorkings({ view }: { view: CheckupView }) {
  const b = view.checkup.bills;
  if (!b) return <Button title="Open Safe to spend" variant="secondary" onPress={() => router.push('/safe-to-spend')} />;
  return (
    <>
      <Aim>Aim: the money in your spending accounts covers every bill in the next {CHECKUP_AIMS.billDays} days.</Aim>
      <Card>
        <Row first label="In spending accounts" note="Less money set aside for goals" value={money(b.money)} strong />
        {b.items.map((item, i) => (
          <Row key={`${item.title}:${item.date}:${i}`} label={item.title} note={formatDate(item.date)} value={`−${money(item.amount)}`} tone={b.shortOn !== null && item.date >= b.shortOn ? 'warning' : undefined} />
        ))}
        <Row label="Left after these bills" value={money(b.money - b.due)} strong tone={b.money < b.due ? 'warning' : undefined} />
      </Card>
      <Button title="Open Safe to spend" variant="secondary" onPress={() => router.push('/safe-to-spend')} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 2

function SafetyWorkings({ view, settings }: { view: CheckupView; settings: CheckupSettings }) {
  const styles = useStyles();
  const { error, save } = useSave();
  const [editing, setEditing] = useState<'essentials' | 'accounts' | null>(null);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = view.checkup.safety;
  const f = view.facts.safety;
  if (!s) return <Aim>Spend with the app for a full month, and this shows how much you'd need for an emergency.</Aim>;
  const essentialMonthly = f.essentialMonthly!;
  const today = dateKey(new Date());
  // With no money kept a month, the goal plans a year.
  const goalBy = s.by ?? `${addMonthsToDate(today, 12).slice(0, 7)}-01`;
  const goalMonthly = f.monthly ?? monthlyFor(s.gap, 12);
  const makeGoal = () => {
    setBusy(true);
    setGoalError(null);
    makeEmergencyGoal(s.gap, goalBy)
      .then(() => router.push('/goals'))
      .catch(() => setGoalError("Couldn't make the goal. Try again."))
      .finally(() => setBusy(false));
  };

  return (
    <>
      <MoneyCard>
        <Text style={styles.heroLabel}>Ready for an emergency</Text>
        <Text style={styles.heroAmount}>
          {money(s.ready)}
          <Text style={styles.heroOf}> of {money(s.target)}</Text>
        </Text>
        <ProgressBar value={s.target > 0 ? s.ready / s.target : 0} status={s.done ? 'ok' : 'pace'} onHero />
        <Text style={styles.heroLine}>
          {s.done
            ? 'Your safety net is in place.'
            : s.by && s.monthsToGo
              ? `${money(s.gap)} to go. At ${money(f.monthly!)} a month you'll be there by ${formatMonth(s.by.slice(0, 7))}.`
              : `${money(s.gap)} to go.`}
        </Text>
        {!s.done &&
          (view.goal ? (
            <Pressable accessibilityRole="button" onPress={() => router.push('/goals')}>
              <Text style={styles.heroLink}>
                Goal set: {money(view.goal.status.monthly)} a month{view.goal.status.due ? ` until ${formatMonth(view.goal.status.due.slice(0, 7))}` : ''}
              </Text>
            </Pressable>
          ) : (
            <Button title={`Make it a goal: ${money(goalMonthly)} a month`} loading={busy} onPress={makeGoal} />
          ))}
        {goalError && <ErrorText>{goalError}</ErrorText>}
      </MoneyCard>

      <SectionTitle>What you'd need: {view.months} months of essentials</SectionTitle>
      <Card>
        {view.essentials.map((line, i) => (
          <Row key={line.id} first={i === 0} label={line.name} value={money(line.amount)} />
        ))}
        {view.yearlyCosts > 0 && <Row label="Yearly costs ÷ 12" note="From your goals and yearly costs" value={money(view.yearlyCosts)} />}
        <Row label="A month of essentials" note="Average of the last 6 full months" value={money(essentialMonthly)} strong />
        <Row label={`× ${view.months} months`} note={view.irregular ? 'Your income is irregular, so 9 is suggested' : 'Your income is regular, so 6 is suggested'} value={money(s.target)} strong />
      </Card>
      <Chips>
        {EMERGENCY_MONTH_CHOICES.map((m) => (
          <Chip key={m} label={`${m} months`} selected={view.months === m} onPress={() => save({ months: m })} />
        ))}
      </Chips>
      <Button title={editing === 'essentials' ? 'Done' : 'Change essentials'} variant="secondary" onPress={() => setEditing(editing === 'essentials' ? null : 'essentials')} />
      {editing === 'essentials' && <EssentialsPicker view={view} settings={settings} save={save} />}

      <SectionTitle>What you have ready</SectionTitle>
      <Card>
        {view.counted.map((b, i) => (
          <Row key={b.account.id} first={i === 0} label={b.account.name} note={b.typeLabel} value={money(b.homeValue ?? 0)} />
        ))}
        {f.dueThisMonth > 0 && <Row label="Bills still due this month" note="Recurring payments and card bills" value={`−${money(f.dueThisMonth)}`} />}
        {f.otherAsides > 0 && <Row label="Set aside for other goals" value={`−${money(f.otherAsides)}`} />}
        <Row label="Ready" value={money(s.ready)} strong />
      </Card>
      <Button title={editing === 'accounts' ? 'Done' : 'Choose accounts'} variant="secondary" onPress={() => setEditing(editing === 'accounts' ? null : 'accounts')} />
      {editing === 'accounts' && (
        <Chips>
          {view.readyChoices.map((b) => {
            const on = settings.accounts ? settings.accounts.includes(b.account.id) : isReadyByDefault(b);
            const base = settings.accounts ?? view.readyChoices.filter(isReadyByDefault).map((x) => x.account.id);
            return (
              <Chip
                key={b.account.id}
                label={b.account.name}
                selected={on}
                onPress={() => save({ accounts: on ? base.filter((id) => id !== b.account.id) : [...base, b.account.id] })}
              />
            );
          })}
        </Chips>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      <Aim>
        On essentials only, ready money lasts {monthsText(s.monthsOnEssentials)}
        {s.monthsOnFull !== null ? `. On your full spending (${money(f.fullMonthly!)} a month), ${monthsText(s.monthsOnFull)}.` : '.'} Funds and shares aren't counted: they can fall just when you need them.
      </Aim>
    </>
  );
}

function EssentialsPicker({ view, settings, save }: { view: CheckupView; settings: CheckupSettings; save: (c: Partial<CheckupSettings>) => void }) {
  const styles = useStyles();
  const choice = settings.essentials;
  const all = view.categories.flatMap((root) => [root, ...root.children]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const toggle = (id: string, on: boolean) => {
    const without = { in: choice.in.filter((x) => x !== id), out: choice.out.filter((x) => x !== id) };
    save({ essentials: on ? { ...without, out: [...without.out, id] } : { ...without, in: [...without.in, id] } });
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.meta}>Tick what you'd still pay in an emergency.</Text>
      {view.categories
        .filter((root) => !root.system)
        .map((root) => (
          <View key={root.id} style={{ gap: 6 }}>
            <Chips>
              {[root, ...root.children].map((c) => {
                const on = isEssential(c, c.parentId ? (byId.get(c.parentId) ?? null) : null, choice);
                return <Chip key={c.id} label={c.name} selected={on} onPress={() => toggle(c.id, on)} />;
              })}
            </Chips>
          </View>
        ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Step 3

function DebtWorkings({ view }: { view: CheckupView }) {
  const d = view.checkup.debt;
  const today = dateKey(new Date());
  return (
    <>
      <Aim>
        Aim: every card at {pct(CHECKUP_AIMS.cardUse)} of its limit or less and its bill paid on time, no card interest or fees in {CHECKUP_AIMS.chargeDays} days, and EMIs at {pct(CHECKUP_AIMS.debt)} of income or less.
      </Aim>
      {d.cards.length > 0 && (
        <>
          <SectionTitle>Cards</SectionTitle>
          <Card>
            {d.cards.map((c, i) => (
              <Row
                key={c.id}
                first={i === 0}
                label={c.name}
                note={[
                  `${money(c.owed)} of ${money(c.limit)}`,
                  c.payDown > 0 ? `Pay ${money(c.payDown)}${c.nextStatement ? ` before ${formatDate(c.nextStatement)}` : ''} to get under ${pct(CHECKUP_AIMS.cardUse)}` : null,
                  c.overdue ? 'Bill past its due date' : null,
                  c.charges > 0 ? `${money(c.charges)} interest and fees in 90 days` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={pct(c.use)}
                tone={c.ok ? undefined : 'warning'}
                onPress={() => router.push(`/account/${c.id}`)}
              />
            ))}
          </Card>
        </>
      )}
      {d.loans.length > 0 && (
        <>
          <SectionTitle>Loans</SectionTitle>
          <Card>
            {d.loans.map((l, i) => (
              <Row
                key={l.id}
                first={i === 0}
                label={l.name}
                note={
                  l.monthly > 0
                    ? `${money(l.monthly)} a month${l.monthsLeft ? ` · paid off by ${formatMonth(addMonthsToDate(today, l.monthsLeft).slice(0, 7))} at this pace` : ''}`
                    : 'No payments in the last 3 months'
                }
                value={money(l.owed)}
                onPress={() => router.push(`/account/${l.id}`)}
              />
            ))}
            {d.debtShare !== null && <Row label="EMIs against income" value={pct(d.debtShare)} strong tone={d.debtShare > CHECKUP_AIMS.debt ? 'warning' : undefined} />}
          </Card>
        </>
      )}
      {d.owedToYou.length > 0 && (
        <>
          <SectionTitle>Owed to you for over two months</SectionTitle>
          <Card>
            {d.owedToYou.map((o, i) => (
              <Row key={o.personId} first={i === 0} label={o.name} note={`Last money moved ${formatDate(o.since)}`} value={money(o.amount)} onPress={() => router.push(`/person/${o.personId}`)} />
            ))}
          </Card>
        </>
      )}
      {!d.hasData && d.owedToYou.length === 0 && <Aim>No cards with a limit and no loans. Add a card's limit on its page to see its use.</Aim>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 4

function SpendingWorkings({ view }: { view: CheckupView }) {
  const s = view.checkup.spending;
  return (
    <>
      <Aim>Aim: no budget over {CHECKUP_AIMS.overMonths} full months running. A budget that keeps going over is a sign the amount is wrong, or the spending is.</Aim>
      {s.noBudgets && <Button title="Set budgets" onPress={() => router.push('/budgets')} />}
      {s.overAgain.length > 0 && (
        <>
          <SectionTitle>Over again</SectionTitle>
          <Card>
            {s.overAgain.map((b, i) => (
              <OverRow key={b.categoryId} first={i === 0} name={b.name} months={b.overRun} limit={b.limit} usual={b.usual} categoryId={b.categoryId} />
            ))}
          </Card>
        </>
      )}
      {s.farUnder.length > 0 && (
        <>
          <SectionTitle>Always far under</SectionTitle>
          <Card>
            {s.farUnder.map((b, i) => (
              <Row key={b.categoryId} first={i === 0} label={b.name} note={`Usually ${money(b.usual)} of ${money(b.limit)}. Lowering it frees money for your goals.`} onPress={() => router.push(`/budget/${b.categoryId}`)} />
            ))}
          </Card>
        </>
      )}
      {(s.subscriptions.count > 0 || s.priceRises > 0 || s.charges > 0) && (
        <>
          <SectionTitle>Worth a look</SectionTitle>
          <Card>
            {s.subscriptions.count > 0 && <Row first label={`${s.subscriptions.count} ${s.subscriptions.count === 1 ? 'subscription' : 'subscriptions'}`} value={`${money(s.subscriptions.yearly)} a year`} onPress={() => router.push('/worth-a-look')} />}
            {s.priceRises > 0 && <Row first={s.subscriptions.count === 0} label={`${s.priceRises} ${s.priceRises === 1 ? 'price went' : 'prices went'} up`} onPress={() => router.push('/worth-a-look')} />}
            {s.charges > 0 && <Row first={s.subscriptions.count === 0 && s.priceRises === 0} label="Bank charges this quarter" value={money(s.charges)} onPress={() => router.push('/worth-a-look')} />}
          </Card>
        </>
      )}
      {!s.noBudgets && s.overAgain.length === 0 && <Aim>Every budget stayed in plan, or went over only once.</Aim>}
    </>
  );
}

function OverRow(props: { name: string; months: number; limit: number; usual: number; categoryId: string; first: boolean }) {
  const styles = useStyles();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const set = () => {
    setState('busy');
    setEveryMonthBudget(props.categoryId, paise(props.usual), false)
      .then(() => setState('done'))
      .catch(() => setState('failed'));
  };
  return (
    <View style={[styles.row, styles.column, !props.first && styles.divided]}>
      <Text style={styles.body}>
        <Text style={styles.strong}>{props.name}</Text> went over {props.months} months running. Budget {money(props.limit)}, usual {money(props.usual)}.
      </Text>
      {state === 'done' ? (
        <Text style={styles.meta}>Set to {money(props.usual)} from next month.</Text>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button title={`Set to ${money(props.usual)}`} variant="secondary" loading={state === 'busy'} onPress={set} />
          <Button title="See entries" variant="secondary" onPress={() => router.push(`/budget/${props.categoryId}`)} />
        </View>
      )}
      {state === 'failed' && <ErrorText>Couldn't change the budget. Try again.</ErrorText>}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Step 5

function GrowingWorkings({ view }: { view: CheckupView }) {
  const styles = useStyles();
  const colors = useColors();
  const g = view.checkup.growing;
  const withIncome = g.months.filter((m) => m.income > 0);
  const top = Math.max(1, ...withIncome.map((m) => Math.abs(m.kept)));
  return (
    <>
      <Aim>Aim: keep {pct(CHECKUP_AIMS.savings)} of income or more, keep every goal on track and miss no SIP or deposit payment.</Aim>
      {withIncome.length > 0 && (
        <>
          <SectionTitle>Kept each month</SectionTitle>
          <Card>
            {withIncome.map((m, i) => (
              <View key={m.month} style={[styles.row, styles.column, i > 0 && styles.divided]}>
                <View style={{ flexDirection: 'row' }}>
                  <Text style={[styles.body, styles.grow]}>{formatMonth(m.month.slice(0, 7))}</Text>
                  <Text style={[styles.value, m.kept < 0 && { color: colors.warning }]}>
                    {m.kept < 0 ? '−' : ''}
                    {money(Math.abs(m.kept))}
                  </Text>
                </View>
                <ProgressBar value={Math.max(0, m.kept) / top} status={m.kept / m.income >= CHECKUP_AIMS.savings ? 'ok' : m.kept > 0 ? 'pace' : 'over'} />
                <Text style={styles.meta}>
                  {pct(m.kept / m.income)} of {money(m.income)}
                  {m.invested > 0 ? ` · ${money(m.invested)} invested` : ''}
                </Text>
              </View>
            ))}
            {g.keptMonthly !== null && <Row label="Kept a month on average" note={g.investedShare !== null ? `${pct(g.investedShare)} of it went into investments` : undefined} value={money(g.keptMonthly)} strong />}
          </Card>
        </>
      )}
      {g.goalsBehind.length > 0 && (
        <>
          <SectionTitle>Goals behind</SectionTitle>
          <Card>
            {g.goalsBehind.map((goal, i) => (
              <Row key={goal.id} first={i === 0} label={goal.name} note={`${money(goal.monthly)} a month gets it back on track`} value={`${money(goal.behind)} behind`} onPress={() => router.push('/goals')} />
            ))}
          </Card>
        </>
      )}
      {g.missed.length > 0 && (
        <>
          <SectionTitle>Missed payments</SectionTitle>
          <Card>
            {g.missed.map((m, i) => (
              <Row key={m.id} first={i === 0} label={m.name} note={`Was due ${formatDate(m.due)}`} onPress={() => router.push(`/recurring/${m.id}`)} />
            ))}
          </Card>
        </>
      )}
      {g.idle > 0 && (
        <Card>
          <Row
            first
            label="Above your safety net and a month's spending"
            note={g.idleEarns !== null ? `At your latest deposit's rate that would earn about ${money(g.idleEarns)} a year. Where it goes is your choice.` : 'Money here could work harder in a deposit or a fund you choose.'}
            value={money(g.idle)}
          />
        </Card>
      )}
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  heroLabel: { fontSize: 13, color: colors.heroMuted },
  heroAmount: { fontSize: 30, fontWeight: '700', color: colors.heroText, ...figures },
  heroOf: { fontSize: 15, fontWeight: '500', color: colors.heroMuted },
  heroLine: { fontSize: 15, color: colors.heroText, lineHeight: 21 },
  heroLink: { fontSize: 14, fontWeight: '600', color: colors.heroAccent },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  column: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  grow: { flex: 1, minWidth: 0 },
  body: { fontSize: 14, color: colors.text, lineHeight: 20 },
  strong: { fontWeight: '600' },
  value: { fontSize: 14, color: colors.text, ...figures },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  aim: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
  pressed: { opacity: 0.7 },
}));
