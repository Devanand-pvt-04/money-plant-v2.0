import { useEffect, useState } from 'react';
import { Alert, ScrollView, Switch, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { formatMoney, paise, parseMoney, type CurrencyCode, type Paise, type PlanLine } from '@money-plant/core';
import { Text } from '@/components/text';
import { formatAmount, formatDay } from '@/components/format';
import { Button, Card, MoneyCard, SectionTitle, figures, radius, useColors, makeStyles } from '@/components/ui';
import { toError } from '@/lib/errors';
import { planFor, savePlan, type GoalView } from '@/lib/goals';
import { homeCurrency } from '@/lib/home-currency';
import { loadSafeToSpend, type SafeToSpend } from '@/lib/safe-to-spend';

interface Loaded {
  safe: SafeToSpend;
  lines: PlanLine[];
  goals: GoalView[];
}

/**
 * BUD-7 (decision 0064): the payday plan. What is already booked before the
 * next income, a set-aside per goal (changeable or skipped), and what is
 * safe to spend once it is saved. Saving writes this month's set-aside rows;
 * a goal linked to an account only says how much to move there yourself.
 */
export default function Payday() {
  const styles = useStyles();
  const colors = useColors();
  const currency = homeCurrency();
  const money = (amount: number) => formatAmount(amount, currency);
  const [data, setData] = useState<Loaded | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const safe = await loadSafeToSpend();
      const { plan, goals } = await planFor(safe.forecast.safe);
      setData({ safe, lines: plan.lines, goals });
      setAmounts(Object.fromEntries(plan.lines.map((l) => [l.goalId, formatMoney(l.amount, currency as CurrencyCode, { symbol: false })])));
    })().catch((e) => Alert.alert("Couldn't make the plan", toError(e).message));
  }, [currency]);

  if (!data) return <View style={styles.container} />;
  const { safe, lines } = data;
  const chosen = lines.map((l) => ({ ...l, amount: paise(skipped[l.goalId] ? 0 : Math.max(0, parseMoney(amounts[l.goalId] ?? '', currency) ?? 0)) }));
  const fromSpending: Paise = paise(chosen.filter((l) => !l.linked).reduce((s, l) => s + l.amount, 0));
  const safeAfter = paise(Math.max(0, safe.forecast.safe - fromSpending));
  const booked = safe.forecast.days.flatMap((d) => d.items).filter((i) => i.kind === 'bill' || i.kind === 'card');
  const accountOf = new Map(data.goals.map((g) => [g.goal.id, g.accountName]));

  async function save() {
    setSaving(true);
    try {
      await savePlan(chosen);
      router.back();
    } catch (e) {
      Alert.alert("Couldn't save the plan", toError(e).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <MoneyCard>
        <Text style={styles.heroLabel}>Safe to spend until {formatDay(`${safe.until}T12:00:00`)}, after the plan</Text>
        <Text style={[styles.heroValue, figures]}>{money(safeAfter)}</Text>
        <Text style={styles.heroNote}>
          {fromSpending > 0 ? `${money(fromSpending)} set aside from ${money(safe.forecast.safe)}.` : 'Nothing to set aside this month.'} A forecast, not a promise.
        </Text>
      </MoneyCard>

      <View style={styles.section}>
        <SectionTitle>Set aside</SectionTitle>
        {lines.length === 0 ? (
          <Card style={styles.padded}>
            <Text style={styles.meta}>Every goal already has this month's set-aside, or none needs one.</Text>
            <Button title="Goals and yearly costs" variant="secondary" onPress={() => router.replace('/goals')} />
          </Card>
        ) : (
          <Card style={styles.padded}>
            {lines.map((l) => (
              <View key={l.goalId} style={styles.lineBlock}>
                <View style={styles.row}>
                  <Text style={styles.rowTitle}>{l.name}</Text>
                  <Switch
                    value={!skipped[l.goalId]}
                    onValueChange={(on) => setSkipped({ ...skipped, [l.goalId]: !on })}
                    accessibilityLabel={`Set aside for ${l.name}`}
                  />
                </View>
                {!skipped[l.goalId] && (
                  <>
                    <TextInput
                      value={amounts[l.goalId] ?? ''}
                      onChangeText={(v) => setAmounts({ ...amounts, [l.goalId]: v })}
                      keyboardType="decimal-pad"
                      style={styles.input}
                      placeholderTextColor={colors.placeholder}
                      accessibilityLabel={`Amount for ${l.name}`}
                    />
                    {l.linked && <Text style={styles.meta}>Move it to {accountOf.get(l.goalId) ?? 'its account'} yourself; safe to spend updates when the transfer arrives.</Text>}
                  </>
                )}
              </View>
            ))}
          </Card>
        )}
      </View>

      {lines.length > 0 && <Button title="Save plan" loading={saving} onPress={() => void save()} />}
      <View style={styles.section}>
        <SectionTitle>Already booked</SectionTitle>
        <Card style={styles.padded}>
          {booked.length === 0 ? (
            <Text style={styles.meta}>No bills or card dues before your next income.</Text>
          ) : (
            booked.map((b, i) => (
              <View key={`${b.title}-${i}`} style={styles.row}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {b.title}, {formatDay(`${b.date < safe.today ? safe.today : b.date}T12:00:00`)}
                </Text>
                <Text style={[styles.rowValue, figures]}>{money(b.amount)}</Text>
              </View>
            ))
          )}
        </Card>
      </View>

      <Text style={styles.meta}>Set-asides are labels: Money Plant never moves money.</Text>
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  heroLabel: { fontSize: 13, color: colors.heroMuted },
  heroValue: { fontSize: 32, fontWeight: '700', color: colors.heroText, marginTop: 2 },
  heroNote: { fontSize: 13, color: colors.heroMuted, marginTop: 4, lineHeight: 19 },
  section: { gap: 8 },
  padded: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowTitle: { flex: 1, fontSize: 15, color: colors.text },
  rowValue: { fontSize: 15, color: colors.text },
  lineBlock: { gap: 6 },
  input: {
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  meta: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
}));
