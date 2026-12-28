import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import { paise, type Paise } from '@money-plant/core';
import { askToReplaceBudgets } from '@/components/budget-overlap';
import { BudgetSheet, startChoiceFor } from '@/components/budget-sheet';
import { CategoryIcon } from '@/components/category-icon';
import { formatMonth, formatSummary } from '@/components/format';
import { Card, figures, makeStyles, radius, useColors } from '@/components/ui';
import { everyMonthBudgets, setBudget, setEveryMonthBudget, type EveryMonthBudgets, type EveryMonthRow } from '@/lib/budgets';
import { requestNotificationPermission } from '@/lib/notifications';
import { useLedger } from '@/lib/use-ledger';

const rupees = formatSummary;
const monthName = (month: string) => formatMonth(month).split(' ')[0]!;

/** A top-level category budgeted through its sub-categories: their every-month budgets added up. */
function subTotal(data: EveryMonthBudgets, row: EveryMonthRow): { sum: Paise; count: number } | null {
  if (row.parent !== null || row.amount !== null || row.thisMonth !== null) return null;
  const subs = data.budgeted.filter((r) => r.parent?.id === row.category.id && r.amount !== null);
  return { sum: paise(subs.reduce((total, r) => total + r.amount!, 0)), count: subs.length };
}

/**
 * BUD-1 (decision 0062): every category's every-month budget on one page,
 * with their total and what each usually spends. Tapping an amount changes
 * it, from next month or now; a category with no budget can get one here.
 */
export default function BudgetDefaults() {
  const styles = useStyles();
  const { data } = useLedger(everyMonthBudgets, null as EveryMonthBudgets | null, 'budget-defaults');
  const [editing, setEditing] = useState<{ row: EveryMonthRow; start: Paise | null } | null>(null);
  if (!data) return null;

  const month = monthName(data.month);
  const counted = data.budgeted.filter((r) => r.amount !== null);
  const usual = paise(counted.reduce((total, r) => total + r.usual, 0));
  const own = data.ownThisMonth;

  async function open(row: EveryMonthRow) {
    if (row.amount === null && row.thisMonth === null) {
      const { proceed, start } = await askToReplaceBudgets(row.category.id, row.category.name);
      if (proceed) setEditing({ row, start });
    } else setEditing({ row, start: null });
  }

  async function save(limit: Paise | null, now: boolean) {
    const { row } = editing!;
    setEditing(null);
    if (row.amount === null) {
      await setBudget(null, row.category.id, limit);
      if (limit !== null) await requestNotificationPermission();
    } else await setEveryMonthBudget(row.category.id, limit, now);
  }

  const current = editing?.row.thisMonth ?? editing?.row.amount ?? null;
  const choice =
    editing && editing.row.amount !== null
      ? startChoiceFor(editing.row.changesFrom, current !== null ? { limit: current, own: editing.row.thisMonth !== null } : undefined)
      : undefined;

  return (
    <>
      <ScrollView contentContainerStyle={styles.container}>
        <Card style={styles.total}>
          <Text style={styles.meta}>All every-month budgets</Text>
          <Text style={styles.big}>{rupees(data.total)}</Text>
          {data.thisMonthTotal !== data.total && (
            <Text style={styles.meta}>
              {month} is {rupees(data.thisMonthTotal)}
              {own.length > 0 ? `: ${own.length === 1 ? own[0] : `${own.length} categories`} ${own.length === 1 ? 'has its' : 'have their'} own ${month} amount.` : '.'}
            </Text>
          )}
          {counted.length > 0 && <Text style={styles.meta}>You usually spend {rupees(usual)} a month in these categories.</Text>}
        </Card>

        {data.budgeted.length > 0 ? (
          <>
            <Text style={styles.hint}>Tap an amount to change it. "Usually" is the average of the last 3 full months.</Text>
            <View style={styles.group}>
              {data.budgeted.map((row, i) => (
                <BudgetedRow
                  key={row.category.id}
                  row={row}
                  month={month}
                  sub={subTotal(data, row)}
                  first={i === 0}
                  onPress={() => {
                    // One budgeted through its sub-categories opens its budget page, where it can get one budget of its own.
                    if (subTotal(data, row)) router.push(`/budget/${row.category.id}`);
                    else void open(row);
                  }}
                />
              ))}
            </View>
          </>
        ) : (
          <Text style={styles.hint}>No budgets yet. Set one below; your total budget is their sum.</Text>
        )}

        {data.unbudgeted.length > 0 && (
          <>
            <Text style={styles.section}>No budget yet</Text>
            <View style={styles.group}>
              {data.unbudgeted.map((row, i) => (
                <UnbudgetedRow key={row.category.id} row={row} first={i === 0} onPress={() => void open(row)} />
              ))}
            </View>
          </>
        )}
      </ScrollView>
      <BudgetSheet
        visible={editing !== null}
        title={`${editing?.row.category.name ?? ''}: every month`}
        note={editing ? (editing.row.usual > 0 ? `You usually spend ${rupees(editing.row.usual)} a month.` : 'No spending here in the last 3 months.') : undefined}
        value={editing?.row.amount ?? editing?.start ?? null}
        removeLabel={editing?.row.amount != null ? 'Remove budget' : undefined}
        startChoice={choice}
        onSave={(limit, now) => void save(limit, now)}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

function BudgetedRow(props: { row: EveryMonthRow; month: string; sub: { sum: Paise; count: number } | null; first: boolean; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const { row, sub } = props;
  const child = row.parent !== null;
  const over = row.amount !== null && row.usual > row.amount;
  const amount = sub ? sub.sum : row.amount;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.category.name}, ${amount !== null ? rupees(amount) : 'no every-month budget'}`}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, child && styles.child, !props.first && styles.divided, pressed && styles.pressed]}
    >
      {!child && <CategoryIcon category={row.category} size={30} />}
      <View style={styles.grow}>
        <Text style={[styles.name, !child && styles.top]} numberOfLines={1}>
          {row.category.name}
        </Text>
        {sub ? (
          <Text style={styles.meta}>{sub.count === 1 ? '1 sub-category budget' : `${sub.count} sub-category budgets`}</Text>
        ) : (
          <Text style={[styles.meta, over && { color: colors.warning }]}>
            {row.usual > 0 ? `usually ${rupees(row.usual)}${over ? ' · more than budget' : ''}` : 'no spending lately'}
          </Text>
        )}
      </View>
      {row.thisMonth !== null && (
        <Text style={styles.chip}>
          {props.month.slice(0, 3)} {rupees(row.thisMonth)}
        </Text>
      )}
      <Text style={[styles.amount, sub ? styles.sum : null]}>{amount !== null ? rupees(amount) : 'Set'}</Text>
    </Pressable>
  );
}

function UnbudgetedRow(props: { row: EveryMonthRow; first: boolean; onPress: () => void }) {
  const styles = useStyles();
  const { row } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Set a budget for ${row.category.name}`}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, !props.first && styles.divided, pressed && styles.pressed]}
    >
      <CategoryIcon category={row.category} size={30} />
      <View style={styles.grow}>
        <Text style={styles.name} numberOfLines={1}>
          {row.parent ? `${row.parent.name} › ${row.category.name}` : row.category.name}
        </Text>
        <Text style={styles.meta}>{row.usual > 0 ? `usually ${rupees(row.usual)}` : 'no spending lately'}</Text>
      </View>
      <Text style={styles.amount}>Set</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, gap: 12, paddingBottom: 40 },
  total: { padding: 16, gap: 6 },
  big: { fontSize: 30, fontWeight: '700', color: colors.text, ...figures },
  meta: { fontSize: 13, color: colors.muted },
  hint: { fontSize: 13, color: colors.muted, marginHorizontal: 4 },
  section: { fontSize: 14, fontWeight: '600', color: colors.muted, marginHorizontal: 4, marginTop: 8 },
  group: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8, paddingHorizontal: 16 },
  child: { paddingLeft: 58 },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.6 },
  grow: { flex: 1 },
  name: { fontSize: 15, color: colors.text },
  top: { fontWeight: '600' },
  amount: { fontSize: 15, fontWeight: '600', color: colors.primary, ...figures },
  sum: { color: colors.text },
  chip: { fontSize: 12, color: colors.warning, backgroundColor: colors.subtle, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', ...figures },
}));
