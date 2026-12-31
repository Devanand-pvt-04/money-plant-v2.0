import { useEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { BUDGET_SORTS, addMonths, budgetPace, combineBudgets, paise, sortBudgets, type BudgetSort, type MonthKey, type Paise, type SortableBudget } from '@money-plant/core';
import { askToReplaceBudgets } from '@/components/budget-overlap';
import { BudgetSheet } from '@/components/budget-sheet';
import { CoverSheet } from '@/components/cover-sheet';
import { categoryStyle } from '@/components/category-style';
import { formatMonth, formatSummary } from '@/components/format';
import { roundingText } from '@/components/budget-sheet';
import { CategoryIcon } from '@/components/category-icon';
import { Sheet } from '@/components/sheet';
import { OfflineNote } from '@/components/offline-note';
import { ErrorText, MoneyCard, ProgressBar, figures, radius, useColors, makeStyles } from '@/components/ui';
import {
  carryChoices,
  coverNames,
  coverOption,
  type CoverOption,
  coverOverspend,
  currentMonth,
  daysLeft,
  incomeByCategory,
  monthOverview,
  setBudget,
  suggestBudgets,
  type BudgetLine,
  type MonthOverview,
} from '@/lib/budgets';
import type { CategoryNode } from '@/lib/categories';
import { kvGet, kvSet } from '@/lib/kv';
import { requestNotificationPermission } from '@/lib/notifications';
import { useLedger } from '@/lib/use-ledger';
import { useSync } from '@/lib/use-sync';
import { changeNotes, closedAt, dismissChangeNotes, reviewOpenEarly } from '@/lib/review-window';

const rupees = formatSummary;
type Segment = 'spending' | 'income';

async function load(month: MonthKey) {
  const [overview, income] = await Promise.all([monthOverview(month), incomeByCategory(month)]);
  // BUD-5: last month's carry questions still waiting for an answer, only while viewing this month.
  const openCarries = month === currentMonth() ? (await carryChoices(addMonths(month, -1), { into: overview })).filter((c) => c.answer === null).length : 0;
  // Decision 0043: this month's review in its last hours, and what late entries changed in answered carries and covers.
  const early = month === currentMonth() && reviewOpenEarly(month);
  const closed = early ? await closedAt(month) : null;
  const changes =
    month === currentMonth()
      ? (await Promise.all([addMonths(month, -1), month].map(async (m) => ({ month: m, lines: await changeNotes(m), closed: await closedAt(m) })))).filter((c) => c.lines.length > 0)
      : [];
  return { overview, income, openCarries, early, closed, changes };
}

const SORT_KEY = 'budgets.sort';
const isSort = (value: string | null): value is BudgetSort => BUDGET_SORTS.some((s) => s.key === value);
const sortable = (l: BudgetLine): SortableBudget => ({ name: l.category!.name, spent: l.spent, limit: l.limit, status: l.pace?.status ?? null });

/** The order the user picked, remembered on this phone. */
function useBudgetSort() {
  const [sort, setSort] = useState<BudgetSort>('attention');
  useEffect(() => {
    kvGet(SORT_KEY)
      .then((saved) => isSort(saved) && setSort(saved))
      .catch(() => {});
  }, []);
  const choose = (next: BudgetSort) => {
    setSort(next);
    kvSet(SORT_KEY, next).catch(() => {});
  };
  return [sort, choose] as const;
}

const budgetHref = (id: string, month: MonthKey) => `/budget/${id}?month=${month}` as const;

/** BUD-1: what a category budgeted through its sub-categories spent in those with a budget; the rest counts outside budgets. */
const budgetedSpend = (subs: readonly BudgetLine[]) => paise(subs.reduce((sum, c) => sum + (c.limit !== null ? c.spent : 0), 0));

/**
 * BUD-6 (decision 0041): in words, what sub-categories going over means for
 * their category: "Eating out is ₹6,000 over. Groceries has ₹3,000 left, so
 * Food is ₹3,000 over." Null when none is over.
 */
function overText(name: string, subs: readonly BudgetLine[]): string | null {
  const budgeted = subs.filter((c) => c.limit !== null);
  const over = budgeted.filter((c) => c.spent > c.limit!);
  if (over.length === 0) return null;
  const under = budgeted.filter((c) => c.spent < c.limit!);
  const overBy = over.reduce((sum, c) => sum + c.spent - c.limit!, 0);
  const left = under.reduce((sum, c) => sum + c.limit! - c.spent, 0);
  const names = (lines: readonly BudgetLine[]) => (lines.length === 1 ? lines[0]!.category!.name : `${lines.length} sub-categories`);
  const first = `${names(over)} ${over.length === 1 ? 'is' : 'are'} ${rupees(paise(overBy))} over.`;
  if (left === 0) return first;
  const net = left - overBy;
  const whole = net < 0 ? `${name} is ${rupees(paise(-net))} over` : net === 0 ? `${name} is right on its budget` : `${name} still has ${rupees(paise(net))} left`;
  return `${first} ${names(under)} ${under.length === 1 ? 'has' : 'have'} ${rupees(paise(left))} left, so ${whole}.`;
}

/** BUD-1, BUD-2 and CAT-1: the month's spending against budget, and the categories behind it. */
export default function Budgets() {
  const colors = useColors();
  const styles = useStyles();
  const [month, setMonth] = useState(currentMonth());
  const [segment, setSegment] = useState<Segment>('spending');
  // The categories with no budget, listed under their one-line summary.
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useBudgetSort();
  const [sorting, setSorting] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; start: Paise | null } | null>(null);
  const { data, reload } = useLedger(() => load(month), null as Awaited<ReturnType<typeof load>> | null, 'budgets');
  const { refresh, refreshing, syncError: error } = useSync();
  // useLedger reloads on focus and on ledger changes; a different month needs a reload too.
  useEffect(() => {
    reload();
  }, [month, reload]);
  if (!data) return null;
  const { overview, income, openCarries, early, closed, changes } = data;

  const roots = overview.lines.filter((l) => !l.category!.parentId);
  const children = (id: string) => sortBudgets(overview.lines.filter((l) => l.category!.parentId === id), sort, sortable);
  // A category budgeted through its sub-categories sorts by their budgets added up and their worst status.
  const rootNumbers = (l: BudgetLine): SortableBudget => {
    const subs = children(l.category!.id);
    return subs.some((c) => c.limit !== null) ? combineBudgets(l.category!.name, budgetedSpend(subs), subs.map(sortable)) : sortable(l);
  };
  // Each top-level category once, with the numbers its budget paces on (decision 0052).
  const views = sortBudgets(roots, sort, rootNumbers).map((l) => rootView(l, children(l.category!.id), overview.elapsed));
  const budgeted = views.filter((v) => v.line.limit !== null);
  // Over, spending fast or with a sub-category over first, then the rest, each group in the chosen order.
  const needsLook = (v: RootView) => v.status !== 'ok' || v.over !== null;
  const ordered = [...budgeted.filter(needsLook), ...budgeted.filter((v) => !needsLook(v))];
  // Categories with no budget: those with spending first, then the rest (none of them built in) to set one on.
  const unbudgeted = views
    .filter((v) => v.line.limit === null && (v.line.spent !== 0 || !v.line.category!.system))
    .sort((a, b) => b.line.spent - a.line.spent);
  const spentUnbudgeted = unbudgeted.filter((v) => v.line.spent !== 0);
  const reviewMonth = month < currentMonth() ? month : addMonths(month, -1);
  const waiting = changes.length + (early ? 1 : 0) + (openCarries > 0 ? 1 : 0);

  async function suggest() {
    const suggestions = await suggestBudgets(month);
    // Only categories with no budget on them or on their sub-categories.
    const missing = [...suggestions].filter(([key]) => roots.some((l) => l.category!.id === key && l.limit === null) && !children(key).some((c) => c.limit !== null));
    if (missing.length === 0) return Alert.alert('Nothing to suggest', 'Every category with spending in the last 3 months already has a budget.');
    Alert.alert(
      'Use suggested budgets?',
      `Sets ${missing.length} budgets from your average spending over the last 3 months, rounded up to ${roundingText()}. They apply to every month, and you can change each one.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Set budgets',
          onPress: async () => {
            for (const [key, limit] of missing) await setBudget(null, key, limit);
            await requestNotificationPermission();
          },
        },
      ],
    );
  }

  async function startBudget(category: CategoryNode) {
    const { proceed, start } = await askToReplaceBudgets(category.id, category.name);
    if (proceed) setEditing({ id: category.id, name: category.name, start });
  }

  return (
    <>
      <ScrollView contentContainerStyle={styles.container} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}>
        {error && <ErrorText>{error}</ErrorText>}
        <OfflineNote />
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth(addMonths(month, -1))} style={styles.arrow}>
            <Feather name="chevron-left" size={20} color={colors.text} />
          </Pressable>
          <Text style={styles.month} numberOfLines={1}>
            {month === currentMonth() ? formatMonth(month).split(' ')[0] : formatMonth(month)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            hitSlop={8}
            disabled={month >= currentMonth()}
            onPress={() => setMonth(addMonths(month, 1))}
            style={[styles.arrow, month >= currentMonth() && styles.disabled]}
          >
            <Feather name="chevron-right" size={20} color={colors.text} />
          </Pressable>
          <View style={styles.grow} />
          <View style={styles.segment}>
            {(['spending', 'income'] as const).map((s) => (
              <Pressable
                key={s}
                accessibilityRole="radio"
                accessibilityState={{ selected: segment === s }}
                onPress={() => setSegment(s)}
                style={[styles.segmentItem, segment === s && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, segment === s && styles.segmentTextOn]}>{s === 'spending' ? 'Spending' : 'Income'}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {segment === 'spending' ? (
          <>
            <Overall line={overview.overall} outside={overview.outside} month={month} elapsed={overview.elapsed} />

            {waiting > 0 && (
              <View style={styles.group}>
                {changes.map((c, i) => (
                  <ChangedRow key={c.month} month={c.month} lines={c.lines} closed={c.closed !== null} first={i === 0} />
                ))}
                {early && <OpenReviewRow month={month} closed={closed !== null} first={changes.length === 0} />}
                {openCarries > 0 && <CarryRow month={addMonths(month, -1)} count={openCarries} first={changes.length === 0 && !early} />}
              </View>
            )}

            <View style={styles.sectionHead}>
              <Text style={[styles.sectionTitle, styles.grow]}>Categories</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Order and edit categories" hitSlop={10} onPress={() => setSorting(true)} style={styles.moreButton}>
                <Feather name="more-horizontal" size={20} color={colors.muted} />
              </Pressable>
            </View>
            {ordered.length > 0 && (
              <View style={styles.group}>
                {ordered.map((v, i) => (
                  <CategoryRow key={v.line.category!.id} view={v} month={month} overview={overview} first={i === 0} />
                ))}
              </View>
            )}
            {unbudgeted.length > 0 && (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAll }} onPress={() => setShowAll(!showAll)} style={styles.noBudget}>
                <Text style={[styles.meta, styles.grow]}>
                  {spentUnbudgeted.length > 0
                    ? `${spentUnbudgeted[0]!.line.category!.name}${spentUnbudgeted.length > 1 ? ` and ${spentUnbudgeted.length - 1} more` : ''} ${spentUnbudgeted.length === 1 ? 'has' : 'have'} spending but no budget`
                    : `${unbudgeted.length} ${unbudgeted.length === 1 ? 'category has' : 'categories have'} no budget`}
                </Text>
                <Text style={styles.link}>{showAll ? 'Hide' : 'Set'}</Text>
              </Pressable>
            )}
            {showAll && unbudgeted.length > 0 && (
              <View style={styles.group}>
                {unbudgeted.map((v, i) => (
                  <UnbudgetedRow key={v.line.category!.id} view={v} month={month} first={i === 0} onSet={() => startBudget(v.line.category!)} />
                ))}
              </View>
            )}
            {overview.moved.length > 0 && (
              <Text style={styles.meta}>
                Not counted as spending: {overview.moved.map((m) => `${m.category.name} ${rupees(m.amount)}`).join(', ')}. This money left your accounts
                but wasn't spent.
              </Text>
            )}
            {overview.missingRates.length > 0 && (
              <Text style={styles.meta}>
                Spends in {overview.missingRates.join(', ')} are left out until the exchange rate loads.
              </Text>
            )}
            <View style={styles.footer}>
              <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push(`/month-review?month=${reviewMonth}`)}>
                <Text style={styles.link}>{formatMonth(reviewMonth).split(' ')[0]} review</Text>
              </Pressable>
              <Pressable accessibilityRole="button" hitSlop={8} onPress={suggest}>
                <Text style={styles.link}>Suggest budgets</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <IncomeList month={month} income={income} />
        )}
      </ScrollView>
      <BudgetSheet
        visible={editing !== null}
        title={`Budget for ${editing?.name ?? ''}`}
        note="Applies to every month. You can change one month from the category."
        value={editing?.start ?? null}
        onSave={async (limit) => {
          const target = editing!;
          setEditing(null);
          await setBudget(null, target.id, limit);
          await requestNotificationPermission();
        }}
        onClose={() => setEditing(null)}
      />
      <Sheet visible={sorting} onClose={() => setSorting(false)} title="Order by">
        {BUDGET_SORTS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: sort === option.key }}
            onPress={() => {
              setSort(option.key);
              setSorting(false);
            }}
            style={({ pressed }) => [styles.sortOption, pressed && styles.pressed]}
          >
            <Text style={styles.sortOptionText}>{option.label}</Text>
            {sort === option.key && <Feather name="check" size={18} color={colors.primary} />}
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setSorting(false);
            router.push('/budget-defaults');
          }}
          style={({ pressed }) => [styles.sortOption, styles.sheetDivided, pressed && styles.pressed]}
        >
          <Text style={styles.sortOptionText}>Every-month budgets</Text>
          <Feather name="chevron-right" size={18} color={colors.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setSorting(false);
            router.push('/goals');
          }}
          style={({ pressed }) => [styles.sortOption, styles.sheetDivided, pressed && styles.pressed]}
        >
          <Text style={styles.sortOptionText}>Goals and yearly costs</Text>
          <Feather name="chevron-right" size={18} color={colors.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setSorting(false);
            router.push('/categories');
          }}
          style={({ pressed }) => [styles.sortOption, styles.sheetDivided, pressed && styles.pressed]}
        >
          <Text style={styles.sortOptionText}>Edit categories</Text>
          <Feather name="chevron-right" size={18} color={colors.muted} />
        </Pressable>
      </Sheet>
    </>
  );
}

/**
 * BUD-2: what is left divided by the days left, today included. Only for this
 * month while under budget. Whole paise, rounded down so it never overstates.
 */
function perDay(line: BudgetLine, month: MonthKey): Paise | null {
  const days = daysLeft(month);
  if (days === null || line.limit === null || line.spent >= line.limit) return null;
  return paise(Math.floor((line.limit - line.spent) / days));
}

/** BUD-1 and BUD-2 on the money card: the total budget, its pace and what's left a day (decision 0015). */
function Overall({ line, outside, month, elapsed }: { line: BudgetLine; outside: Paise; month: MonthKey; elapsed: number }) {
  const colors = useColors();
  const styles = useStyles();
  const days = daysLeft(month);
  const status = line.pace?.status ?? 'ok';
  const budgeted = line.limit !== null;
  const daily = perDay(line, month);
  const left = budgeted ? line.limit! - line.spent : 0;
  const pill = status === 'over' ? 'Over budget' : status === 'pace' ? 'Spending fast' : 'On track';
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(budgetHref('overall', month))} style={({ pressed }) => pressed && styles.pressed}>
      <MoneyCard style={styles.overall}>
        <View style={styles.row}>
          <Text style={[styles.heroMuted, styles.grow]}>{budgeted ? 'Spent in your budgets' : 'All spending'}</Text>
          {budgeted && <Text style={[styles.pill, status === 'ok' ? styles.pillOk : styles.pillWarn]}>{pill}</Text>}
        </View>
        <View style={styles.big}>
          <Text style={[styles.bigAmount, status === 'over' && { color: colors.heroDanger }]}>{rupees(line.spent)}</Text>
          {budgeted && (
            // Decision 0062: the total opens every category's every-month budget.
            <Pressable accessibilityRole="link" accessibilityLabel={`Budget ${rupees(line.limit!)}, see every-month budgets`} hitSlop={8} onPress={() => router.push('/budget-defaults')}>
              <Text style={[styles.heroMuted, styles.heroLink]}>of {rupees(line.limit!)}</Text>
            </Pressable>
          )}
        </View>
        {budgeted && <ProgressBar value={line.spent / line.limit!} status={status} marker={elapsed} onHero />}
        {budgeted && (
          <View style={styles.row}>
            <Text style={[styles.heroMuted, styles.grow]}>
              {status === 'over'
                ? `Over by ${rupees(-left)}`
                : status === 'pace'
                  ? `On pace for ${rupees(line.pace!.projected)}`
                  : `${rupees(left)} left`}
              {days !== null ? ` · ${days === 1 ? 'last day' : `${days} days`}` : ''}
            </Text>
            {daily !== null && <Text style={styles.heroDaily}>≈ {rupees(daily)} a day</Text>}
          </View>
        )}
        {!budgeted ? (
          <Text style={styles.heroMuted}>Set budgets on the categories you want to track. Your total budget is their sum.</Text>
        ) : (
          outside > 0 && <Text style={styles.heroMuted}>{rupees(outside)} spent outside your budgets</Text>
        )}
      </MoneyCard>
    </Pressable>
  );
}

/** A top-level category's numbers on the Budgets tab. */
interface RootView {
  /** Its budget line; one budgeted through its sub-categories paces against their budgets added up (BUD-2). */
  line: BudgetLine;
  status: 'ok' | 'pace' | 'over';
  /** BUD-6: what sub-categories going over means for it, or null. */
  over: string | null;
  subs: BudgetLine[];
}

function rootView(root: BudgetLine, subs: BudgetLine[], elapsed: number): RootView {
  const childBudgets = subs.some((c) => c.limit !== null);
  const childLimit = childBudgets ? subs.reduce((sum, c) => sum + (c.limit ?? 0), 0) : 0;
  const counted = childBudgets ? budgetedSpend(subs) : root.spent;
  const line: BudgetLine =
    childBudgets && root.limit === null && childLimit > 0
      ? { ...root, spent: counted, limit: paise(childLimit), pace: budgetPace(counted, paise(childLimit), elapsed) }
      : root;
  return { line, status: line.pace?.status ?? 'ok', over: childBudgets ? overText(root.category!.name, subs) : null, subs };
}

/** One line in a grouped card: an icon, a title with a note under it, and something on the right. */
function GroupRow(props: { icon: React.ReactNode; title: string; note?: string; noteColor?: string; right?: React.ReactNode; first: boolean; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={({ pressed }) => [styles.groupRow, !props.first && styles.divided, pressed && styles.pressed]}>
      {props.icon}
      <View style={styles.grow}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {props.title}
        </Text>
        {props.note && (
          <Text style={[styles.rowNote, props.noteColor ? { color: props.noteColor } : null]} numberOfLines={2}>
            {props.note}
          </Text>
        )}
      </View>
      {props.right ?? <Feather name="chevron-right" size={18} color={colors.muted} />}
    </Pressable>
  );
}

function RoundIcon({ name, color }: { name: React.ComponentProps<typeof Feather>['name']; color: string }) {
  const styles = useStyles();
  return (
    <View style={styles.roundIcon}>
      <Feather name={name} size={16} color={color} />
    </View>
  );
}

/** Decision 0043: what late entries changed in a month's answered carries and covers, until OK. */
function ChangedRow({ month, lines, closed, first }: { month: MonthKey; lines: string[]; closed: boolean; first: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const name = formatMonth(month).split(' ')[0];
  return (
    <GroupRow
      icon={<RoundIcon name="alert-circle" color={colors.warning} />}
      title={`${name} changed after you ${closed ? 'closed it' : 'chose'}`}
      note={lines.join(' ')}
      first={first}
      onPress={() => router.push(`/month-review?month=${month}`)}
      right={
        <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss the note on ${name}`} hitSlop={10} onPress={() => void dismissChangeNotes(month)}>
          <Text style={styles.link}>OK</Text>
        </Pressable>
      }
    />
  );
}

/** Decisions 0043, 0066: this month's review, open all of its last day. */
function OpenReviewRow({ month, closed, first }: { month: MonthKey; closed: boolean; first: boolean }) {
  const colors = useColors();
  const name = formatMonth(month).split(' ')[0];
  return (
    <GroupRow
      icon={<RoundIcon name="file-text" color={colors.primary} />}
      title={closed ? `You closed ${name}` : `${name} review is open`}
      note={closed ? 'Your review is ready. Anything that comes in later updates it, and is marked when you next open it.' : `It's the last day. Open it and close ${name} whenever your month feels done.`}
      first={first}
      onPress={() => router.push(`/month-review?month=${month}`)}
    />
  );
}

/** BUD-5: last month's leftovers and overspends still to decide on, opening the review where they're asked. */
function CarryRow({ month, count, first }: { month: MonthKey; count: number; first: boolean }) {
  const colors = useColors();
  const name = formatMonth(month).split(' ')[0];
  return (
    <GroupRow
      icon={<RoundIcon name="corner-down-right" color={colors.primary} />}
      title={`Carry ${name}'s leftovers`}
      note={`${count} ${count === 1 ? 'category' : 'categories'} to decide on`}
      first={first}
      onPress={() => router.push(`/month-review?month=${month}`)}
    />
  );
}

/**
 * BUD-2, BUD-6 (decision 0053): one budgeted category. What's left or over,
 * its bar with the tick where an even pace would be today, and a line under it:
 * why it needs a look, if it does, and what's left a day. This month, Cover
 * moves money from sub-categories with some left (decision 0041).
 */
function CategoryRow({ view, month, overview, first }: { view: RootView; month: MonthKey; overview: MonthOverview; first: boolean }) {
  const [covering, setCovering] = useState<CoverOption | null>(null);
  const colors = useColors();
  const styles = useStyles();
  const { line, status, over } = view;
  const category = line.category!;
  const left = line.limit! - line.spent;
  const daily = perDay(line, month);
  const note =
    status === 'over'
      ? 'Over budget'
      : status === 'pace'
        ? `Spending fast · on pace for ${rupees(line.pace!.projected)}`
        : (over?.split('. ')[0]?.replace(/\.$/, '') ?? null);
  const noteColor = status === 'pace' && over === null ? colors.warning : colors.danger;
  const cover =
    overview.month === currentMonth()
      ? (view.subs.map((c) => coverOption(overview, c.category!.id)).find((o) => o !== null) ?? coverOption(overview, category.id))
      : null;
  const ask = () => cover && setCovering(cover);
  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => router.push(budgetHref(category.id, month))} style={({ pressed }) => [styles.groupRow, !first && styles.divided, pressed && styles.pressed]}>
        <CategoryIcon category={category} />
        <View style={[styles.grow, styles.trackBody]}>
          <View style={styles.row}>
            <Text style={[styles.rowTitle, styles.grow]} numberOfLines={1}>
              {category.name}
            </Text>
            <Text style={[styles.left, left < 0 && { color: colors.danger }, status === 'pace' && { color: colors.warning }]}>
              {left < 0 ? `${rupees(paise(-left))} over` : `${rupees(paise(left))} left`}
            </Text>
          </View>
          <ProgressBar value={line.spent / line.limit!} status={status} color={categoryStyle(category).color} marker={overview.elapsed} />
          {(note !== null || daily !== null || cover) && (
            <View style={styles.row}>
              <Text style={[styles.rowNote, styles.grow, note !== null && { color: noteColor }]} numberOfLines={1}>
                {note ?? ''}
              </Text>
              {cover ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Cover from ${coverNames(cover)}`} hitSlop={8} onPress={ask}>
                  <Text style={styles.link}>Cover</Text>
                </Pressable>
              ) : (
                daily !== null && <Text style={styles.rowNote}>{rupees(daily)} a day</Text>
              )}
            </View>
          )}
        </View>
      </Pressable>
      <CoverSheet option={covering} onClose={() => setCovering(null)} onCover={(option) => void coverOverspend(option)} />
    </>
  );
}

/** A category with no budget yet: what it spent, and a way to set one. */
function UnbudgetedRow({ view, month, first, onSet }: { view: RootView; month: MonthKey; first: boolean; onSet: () => void }) {
  const styles = useStyles();
  const category = view.line.category!;
  return (
    <GroupRow
      icon={<CategoryIcon category={category} />}
      title={category.name}
      note={view.line.spent !== 0 ? `${rupees(view.line.spent)} spent` : 'Nothing spent yet'}
      first={first}
      onPress={() => router.push(budgetHref(category.id, month))}
      right={
        category.system ? undefined : (
          <Pressable accessibilityRole="button" accessibilityLabel={`Set a budget for ${category.name}`} hitSlop={8} onPress={onSet}>
            <Text style={styles.link}>Set budget</Text>
          </Pressable>
        )
      }
    />
  );
}

function IncomeList({ month, income }: { month: MonthKey; income: { category: CategoryNode; amount: Paise }[] }) {
  const colors = useColors();
  const styles = useStyles();
  const total = income.reduce((sum, line) => sum + line.amount, 0);
  return (
    <>
      <MoneyCard style={styles.overall}>
        <Text style={styles.heroMuted}>Money in</Text>
        <Text style={[styles.bigAmount, total > 0 && { color: colors.heroAccent }]}>{rupees(total)}</Text>
      </MoneyCard>
      {income.length === 0 && <Text style={styles.meta}>No income this month yet.</Text>}
      {income.length > 0 && (
        <View style={styles.group}>
          {income.map(({ category, amount }, i) => (
            <GroupRow
              key={category.id}
              icon={<CategoryIcon category={category} />}
              title={category.name}
              first={i === 0}
              onPress={() => router.push(budgetHref(category.id, month))}
              right={<Text style={styles.left}>{rupees(amount)}</Text>}
            />
          ))}
        </View>
      )}
      <Pressable accessibilityRole="button" onPress={() => router.push('/categories')} style={styles.more}>
        <Text style={styles.link}>Edit income categories</Text>
      </Pressable>
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { paddingHorizontal: 16, paddingBottom: 104, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  arrow: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.3 },
  month: { fontSize: 18, fontWeight: '600', color: colors.text, textAlign: 'center', flexShrink: 1 },
  segment: { flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: radius.pill, padding: 3 },
  segmentItem: { minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.ink },
  segmentText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.onInk },
  overall: { gap: 10, paddingVertical: 18 },
  big: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  bigAmount: { fontSize: 32, fontWeight: '700', color: colors.heroText, letterSpacing: -0.5, ...figures },
  heroMuted: { fontSize: 13, color: colors.heroMuted, lineHeight: 19, ...figures },
  heroLink: { textDecorationLine: 'underline' },
  heroDaily: { fontSize: 13, fontWeight: '600', color: colors.heroText, ...figures },
  pill: { fontSize: 12, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  pillOk: { color: colors.heroAccent, backgroundColor: colors.heroPill },
  pillWarn: { color: colors.heroWarning, backgroundColor: 'rgba(240,163,94,0.16)' },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 6 },
  sortOption: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 4 },
  sortOptionText: { flex: 1, fontSize: 15, color: colors.text },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.muted, marginTop: 6, marginHorizontal: 4 },
  group: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  rowTitle: { fontSize: 15, color: colors.text },
  rowNote: { fontSize: 13, color: colors.muted, lineHeight: 18, marginTop: 2, ...figures },
  roundIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  trackBody: { gap: 6 },
  left: { fontSize: 14, color: colors.text, ...figures },
  moreButton: { minWidth: 36, minHeight: 32, alignItems: 'flex-end', justifyContent: 'center' },
  noBudget: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 4 },
  footer: { flexDirection: 'row', justifyContent: 'center', gap: 24, minHeight: 44, alignItems: 'center', marginTop: 4 },
  sheetDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  link: { fontSize: 13, fontWeight: '600', color: colors.primary },
  pressed: { opacity: 0.85 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
}));
