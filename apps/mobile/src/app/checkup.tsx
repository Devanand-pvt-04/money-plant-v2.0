import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { CHECKUP_MIN_CHECKS, scoreWord, type Check } from '@money-plant/core';
import { Chip, Chips, ErrorText, MoneyCard, ProgressBar, figures, makeStyles, radius, useColors } from '@/components/ui';
import { loadCheckup, setCheckupSettings, useCheckupSettings, type CheckupSettings, type CheckupView } from '@/lib/checkup';
import { useLedger } from '@/lib/use-ledger';

/**
 * NW-8 (decision 0064): the money check-up. The score and one thing to fix
 * first, then the six checks folded, each opening to its aim, why and step.
 */
export default function CheckupScreen() {
  const styles = useStyles();
  const settings = useCheckupSettings();
  const { data } = useLedger<CheckupView | null>(() => loadCheckup(undefined, settings), null, `checkup:${settings.health}:${settings.term}`);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <ScrollView contentContainerStyle={styles.container} />;
  const { checkup, insuranceSeen } = data;
  const { score, fixFirst } = checkup;
  const withData = checkup.checks.filter((c) => c.points !== null).length;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <MoneyCard>
        <Text style={styles.heroLabel}>Money check-up</Text>
        {score === null ? (
          <>
            <Text style={styles.heroScore}>Not enough data yet</Text>
            <Text style={styles.heroNote}>
              {withData} of {CHECKUP_MIN_CHECKS} checks needed so far. Answer the insurance questions below, or keep using the app for a month.
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.heroScore}>
              {score}
              <Text style={styles.heroOutOf}> / 100 · {scoreWord(score)}</Text>
            </Text>
            <Text style={styles.heroNote}>From your own entries. This is not a credit score.</Text>
          </>
        )}
      </MoneyCard>

      {fixFirst && (
        <View style={styles.fix}>
          <Text style={styles.fixLabel}>Fix first: {fixFirst.title}</Text>
          <Text style={styles.body}>{fixFirst.step}</Text>
        </View>
      )}

      <View style={styles.list}>
        {checkup.checks.map((check, i) => (
          <CheckRow
            key={check.key}
            check={check}
            first={i === 0}
            open={open === check.key}
            onPress={() => setOpen(open === check.key ? null : check.key)}
            insurance={check.key === 'insurance' ? { settings, seen: insuranceSeen } : null}
          />
        ))}
      </View>
      <Text style={styles.meta}>Averages use your last three full months. Worked out on this phone.</Text>
    </ScrollView>
  );
}

function CheckRow(props: { check: Check; first: boolean; open: boolean; onPress: () => void; insurance: { settings: CheckupSettings; seen: boolean } | null }) {
  const colors = useColors();
  const styles = useStyles();
  const { check, open } = props;
  const status = check.points === null ? undefined : check.points >= 100 ? 'ok' : check.points >= 50 ? 'pace' : 'over';
  // The insurance questions show without a tap while they are unanswered: they are the only input here.
  const showInsurance = props.insurance && (open || check.points === null);
  return (
    <View style={[styles.row, !props.first && styles.rowDivided]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={props.onPress} style={({ pressed }) => [styles.rowHead, pressed && styles.pressed]}>
        <View style={styles.grow}>
          <Text style={styles.name}>{check.title}</Text>
          <Text style={styles.meta}>{check.shown ?? 'No data yet'}</Text>
        </View>
        <Text style={styles.points}>{check.points === null ? '' : check.points}</Text>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {check.points !== null && <ProgressBar value={check.points / 100} status={status} />}
      {open && (
        <View style={styles.detail}>
          <Text style={styles.body}>
            <Text style={styles.strong}>Aim: </Text>
            {check.aim}
          </Text>
          <Text style={styles.body}>{check.why}</Text>
          <Text style={styles.body}>
            <Text style={styles.strong}>Next: </Text>
            {check.step}
          </Text>
        </View>
      )}
      {showInsurance && <InsuranceQuestions settings={props.insurance!.settings} seen={props.insurance!.seen} />}
    </View>
  );
}

function InsuranceQuestions({ settings, seen }: { settings: CheckupSettings; seen: boolean }) {
  const styles = useStyles();
  const [error, setError] = useState<string | null>(null);
  const save = (change: Partial<CheckupSettings>) => {
    setError(null);
    setCheckupSettings(change).catch(() => setError("Couldn't save. Check your connection and try again."));
  };
  return (
    <View style={styles.detail}>
      {seen && settings.health === null && <Text style={styles.meta}>Looks like you paid an insurance premium this year.</Text>}
      <Text style={styles.body}>Do you have health cover?</Text>
      <Chips>
        <Chip label="Yes" selected={settings.health === true} onPress={() => save({ health: true })} />
        <Chip label="No" selected={settings.health === false} onPress={() => save({ health: false })} />
      </Chips>
      <Text style={styles.body}>Do you have term life cover, or does no one depend on your income?</Text>
      <Chips>
        <Chip label="Yes" selected={settings.term === true} onPress={() => save({ term: true })} />
        <Chip label="No" selected={settings.term === false} onPress={() => save({ term: false })} />
      </Chips>
      {error && <ErrorText>{error}</ErrorText>}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  heroLabel: { fontSize: 13, color: colors.heroMuted },
  heroScore: { fontSize: 34, fontWeight: '700', color: colors.heroText, marginTop: 4, ...figures },
  heroOutOf: { fontSize: 16, fontWeight: '500', color: colors.heroMuted },
  heroNote: { fontSize: 13, color: colors.heroMuted, marginTop: 6, lineHeight: 18 },
  fix: { padding: 14, borderRadius: radius.lg, backgroundColor: colors.warningSurface, gap: 4 },
  fixLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
  list: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14 },
  row: { paddingVertical: 12, gap: 8 },
  rowDivided: { borderTopWidth: 1, borderTopColor: colors.divider },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pressed: { opacity: 0.7 },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '500', color: colors.text },
  points: { fontSize: 15, fontWeight: '600', color: colors.text, ...figures },
  detail: { gap: 8, paddingTop: 4 },
  body: { fontSize: 14, color: colors.secondary, lineHeight: 20 },
  strong: { fontWeight: '600', color: colors.text },
  meta: { fontSize: 12, color: colors.muted },
}));
