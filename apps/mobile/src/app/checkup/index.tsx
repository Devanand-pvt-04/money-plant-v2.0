import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { STEP_ORDER, paise, type Move, type StepKey, type StepState } from '@money-plant/core';
import { Button, Card, ErrorText, MoneyCard, ProgressBar, SectionTitle, makeStyles, radius, useColors } from '@/components/ui';
import { setEveryMonthBudget } from '@/lib/budgets';
import { loadCheckup, useCheckupSettings, type CheckupView } from '@/lib/checkup';
import { STEP_GOALS, STEP_TITLES, checkupMoney, checkupPct, moveText, stepGap, stepLine } from '@/lib/checkup-words';
import { useLedger } from '@/lib/use-ledger';

/**
 * NW-8 (decision 0065): the money check-up ladder. The step the user is on
 * with its gap, up to three moves for the month, then the five steps, each
 * opening to its workings.
 */
export default function CheckupScreen() {
  const styles = useStyles();
  const settings = useCheckupSettings();
  const { data } = useLedger<CheckupView | null>(() => loadCheckup(undefined, settings), null, `checkup:${JSON.stringify(settings)}`);
  if (!data) return <ScrollView contentContainerStyle={styles.container} />;
  const c = data.checkup;
  const step = c.now;
  const position = step ? STEP_ORDER.indexOf(step) + 1 : null;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <MoneyCard>
        {step ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.heroLabel}>
              You're on step {position} of {STEP_ORDER.length}
            </Text>
            <Text style={styles.heroTitle}>{STEP_GOALS[step]}</Text>
            <Text style={styles.heroLine}>{stepGap(step, c)}</Text>
            {step === 'safety' && c.safety && <ProgressBar value={c.safety.target > 0 ? c.safety.ready / c.safety.target : 0} status="pace" onHero />}
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            <Text style={styles.heroLabel}>Money check-up</Text>
            <Text style={styles.heroTitle}>Every step done</Text>
            <Text style={styles.heroLine}>Keep it there. Each step below shows its numbers.</Text>
          </View>
        )}
        {step && (
          <Pressable accessibilityRole="button" onPress={() => router.push(`/checkup/${step}`)} hitSlop={8}>
            <Text style={styles.heroLink}>See the workings</Text>
          </Pressable>
        )}
      </MoneyCard>

      {c.moves.length > 0 && (
        <>
          <SectionTitle>This month's moves</SectionTitle>
          <Card>
            {c.moves.map((move, i) => (
              <MoveRow key={`${move.kind}:${i}`} move={move} first={i === 0} />
            ))}
          </Card>
        </>
      )}

      <SectionTitle>The five steps</SectionTitle>
      <Card>
        {STEP_ORDER.map((key, i) => (
          <StepRow key={key} step={key} index={i + 1} state={c.states[key]} now={key === step} line={stepLine(key, c)} first={i === 0} />
        ))}
      </Card>

      <TrustLine view={data} />
    </ScrollView>
  );
}

function StepRow(props: { step: StepKey; index: number; state: StepState; now: boolean; line: string; first: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { state } = props;
  const dot = state === 'done' ? colors.primary : props.now ? colors.warning : colors.track;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Step ${props.index}, ${STEP_TITLES[props.step]}, ${state === 'done' ? 'done' : props.now ? 'you are here' : state === 'nodata' ? 'no data yet' : 'to do'}`}
      onPress={() => router.push(`/checkup/${props.step}`)}
      style={({ pressed }) => [styles.step, !props.first && styles.divided, props.now && styles.stepNow, pressed && styles.pressed]}
    >
      <View style={[styles.dot, { backgroundColor: dot }]}>
        {state === 'done' ? <Feather name="check" size={13} color={colors.onInk} /> : <Text style={styles.dotText}>{props.index}</Text>}
      </View>
      <View style={styles.grow}>
        <Text style={styles.name}>{STEP_TITLES[props.step]}</Text>
        <Text style={styles.meta}>{props.line}</Text>
      </View>
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </Pressable>
  );
}

function MoveRow({ move, first }: { move: Move; first: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const { text, action } = moveText(move);
  const go = () => {
    switch (action) {
      case 'safety':
        return router.push('/checkup/safety');
      case 'budgets':
        return router.push('/budgets');
      case 'card':
        return router.push(`/account/${move.kind === 'card' || move.kind === 'card_overdue' ? move.cardId : ''}`);
      case 'worth':
        return router.push('/worth-a-look');
      case 'person':
        return move.kind === 'friend' ? router.push(`/person/${move.personId}`) : undefined;
      case 'goals':
        return router.push('/goals');
      case 'review':
        return router.push('/review');
      case 'safe':
        return router.push('/safe-to-spend');
      case 'budget':
        return undefined;
    }
  };
  if (move.kind === 'budget') {
    const set = () => {
      setState('busy');
      // Decision 0058: an every-month change starts next month.
      setEveryMonthBudget(move.categoryId, paise(move.usual), false)
        .then(() => setState('done'))
        .catch(() => setState('failed'));
    };
    return (
      <View style={[styles.move, !first && styles.divided]}>
        <Text style={styles.body}>{text}</Text>
        {state === 'done' ? (
          <Text style={styles.meta}>Set to {checkupMoney(move.usual)} from next month.</Text>
        ) : (
          <View style={styles.actions}>
            <Button title={`Set to ${checkupMoney(move.usual)}`} variant="secondary" loading={state === 'busy'} onPress={set} />
          </View>
        )}
        {state === 'failed' && <ErrorText>Couldn't change the budget. Try again.</ErrorText>}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" onPress={go} style={({ pressed }) => [styles.moveRow, !first && styles.divided, pressed && styles.pressed]}>
      <Text style={[styles.body, styles.grow]}>{text}</Text>
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </Pressable>
  );
}

function TrustLine({ view }: { view: CheckupView }) {
  const styles = useStyles();
  const t = view.checkup.trust;
  const parts: string[] = [];
  if (t.filedShare !== null) parts.push(`${checkupPct(t.filedShare)} of spending filed`);
  if (t.pending > 0) parts.push(`${t.pending} to review`);
  if (t.quiet.length > 0) parts.push(`${t.quiet.length === 1 ? `${t.quiet[0]} has` : `${t.quiet.length} accounts have`} no entries in 30 days`);
  const line = parts.length > 0 ? `Based on ${parts.join(' · ')}.` : 'Based on your own entries.';
  return (
    <Pressable accessibilityRole="button" disabled={!t.low} onPress={() => router.push('/review')}>
      <Text style={styles.trust}>
        {line} {t.low ? 'Some numbers may be off until these are filed. ' : ''}Worked out on this phone.
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  heroLabel: { fontSize: 13, color: colors.heroMuted },
  heroTitle: { fontSize: 24, fontWeight: '700', color: colors.heroText },
  heroLine: { fontSize: 15, color: colors.heroText, lineHeight: 21 },
  heroLink: { fontSize: 14, fontWeight: '600', color: colors.heroAccent },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  stepNow: { backgroundColor: colors.warningSurface },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  dotText: { fontSize: 12, fontWeight: '700', color: colors.text },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18, marginTop: 2 },
  body: { fontSize: 14, color: colors.text, lineHeight: 20 },
  move: { padding: 14, gap: 8 },
  moveRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  actions: { alignSelf: 'flex-start' },
  pressed: { opacity: 0.7 },
  trust: { fontSize: 12, color: colors.muted, lineHeight: 17, paddingHorizontal: 4 },
}));
