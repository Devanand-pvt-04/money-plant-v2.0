import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { addMonths, budgetPace, daysInMonth, paise, standout, type MonthKey, type Pace, type Paise } from '@money-plant/core';
import { askToReplaceBudgets } from '@/components/budget-overlap';
import { CoverSheet } from '@/components/cover-sheet';
import { BudgetSheet, startChoiceFor } from '@/components/budget-sheet';
import { categoryStyle } from '@/components/category-style';
import { formatDate, formatDay, formatMonth, formatHome as rupees } from '@/components/format';
import { LineChart } from '@/components/line-chart';
import { CategoryIcon } from '@/components/category-icon';
import { Sheet } from '@/components/sheet';
import { Initial, ProgressBar, SectionTitle, radius, useColors, makeStyles, MoneyCard } from '@/components/ui';
import {
  carryText,
  categoryBreakdown,
  changeOverspend,
  coverNames,
  coverOption,
  coverOverspend,
  currentMonth,
  daysLeft,
  defaultChangeStarts,
  monthOverview,
  setBudget,
  setEveryMonthBudget,
  spreadText,
  stopOverspend,
  type BudgetEntry,
  type BudgetLine,
  type CategoryBreakdown,
  type CoverOption,
  type OverspendDebt,
} from '@/lib/budgets';
import { SpreadSheet } from '@/components/spread-sheet';
import { categoryNames, flatten, listCategories, type CategoryNode } from '@/lib/categories';
import { requestNotificationPermission } from '@/lib/notifications';
import { useLedger } from '@/lib/use-ledger';

interface Data {
  month: MonthKey;
  category: CategoryNode | null;
  line: BudgetLine | null;
  detail: CategoryBreakdown;
  names: Map<string, string>;
  /** Spent outside budgets this month, for the total. */
  outside: Paise;
  /** How much of the month has passed, for the pace marker. */
  elapsed: number;
  parentName: string | null;
  /** A category's sub-categories this month, for one budgeted through them. */
  subs: BudgetLine[];
  /** BUD-6: this month, what other sub-categories could cover of this one's overspend. */
  cover: CoverOption | null;
  /** Decision 0058: the first month a change to the every-month budget applies to. */
  changesFrom: MonthKey;
}

async function load(id: string, month: MonthKey): Promise<Data> {
  const categoryId = id === 'overall' ? null : id;
  const [overview, detail, names, tree] = await Promise.all([monthOverview(month), categoryBreakdown(month, categoryId, { page: true }), categoryNames(), listCategories()]);
  const category = categoryId === null ? null : (flatten(tree).find((c) => c.id === categoryId) ?? null);
  const line = categoryId === null ? overview.overall : (overview.lines.find((l) => l.category?.id === categoryId) ?? null);
  const parentName = category?.parentId ? (names.get(category.parentId) ?? null) : null;
  const subs = categoryId === null ? [] : overview.lines.filter((l) => l.category?.parentId === categoryId);
  const cover = categoryId !== null && month === currentMonth() ? coverOption(overview, categoryId) : null;
  const changesFrom = categoryId !== null ? await defaultChangeStarts(categoryId) : currentMonth();
  return { month, category, line, detail, names, outside: overview.outside, elapsed: overview.elapsed, parentName, subs, cover, changesFrom };
}

/** Places shown before "Show all", and as filters. */
const TOP = 5;

type Tab = 'entries' | 'insights';
type Order = 'date' | 'place' | 'biggest';
const ORDERS: Record<Order, string> = { date: 'By date', place: 'By place', biggest: 'Biggest first' };
type Filter = { kind: 'place' | 'category' | 'account'; id: string } | null;

const shortMonth = (month: MonthKey) => formatMonth(month).slice(0, 3);
const monthName = (month: MonthKey) => formatMonth(month).split(' ')[0]!;
const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Decision 0058: what the every-month sheet says. A change to an existing
 * budget applies from next month, so this month keeps its budget unless the
 * user changes it with "<Month> only". With the start choice on the sheet
 * (decision 0062) the choice says it instead.
 */
function defaultNote(data: Data, setting: { default: Paise | null; override: Paise | null }, choosing: boolean): string {
  const now = currentMonth();
  if (setting.default === null || data.changesFrom <= now || choosing) return 'Applies to every month unless you change one.';
  const from = `Changes apply from ${monthName(data.changesFrom)}.`;
  if (data.month !== now) return `${from} ${monthName(now)} and the months before keep their budget.`;
  return `${from} ${monthName(now)} stays at ${rupees(setting.override ?? setting.default)}; change it with "${monthName(now)} only".`;
}

/** What's left a day while under budget this month, today included (decision 0015). */
function perDay(line: BudgetLine | null, month: MonthKey): Paise | null {
  const days = daysLeft(month);
  if (days === null || !line || line.limit === null || line.spent >= line.limit) return null;
  return paise(Math.floor((line.limit - line.spent) / days));
}

/**
 * BUD-1 and BUD-3 (decision 0038): one budget for a month. The money card
 * shows spending against an even pace; then two tabs. Entries lists every
 * entry that counts here, by day, by place or biggest first, with filters.
 * Insights has what's safe to spend, where the month ends, the entry that
 * stands out, last month by the same day, 6 months, the split by
 * sub-category and place and payments still due. The budget amount on the
 * money card opens one sheet with everything about the budget: every month,
 * this month only, carry-over, overspends coming off, covering from other
 * sub-categories (decision 0041). Income categories show what came in, with
 * no budget.
 *
 * Decision 0053: the amount sits on its own line so it never clips, the
 * budget is a small button beside "Spent this month", and a category
 * budgeted through its sub-categories adds theirs up, with pace and a day's
 * amount. Underline tabs, the order in a menu, one card of entries by day.
 */
export default function CategoryMonth() {
  const colors = useColors();
  const styles = useStyles();
  const params = useLocalSearchParams<{ id: string; month?: string }>();
  // The month asked for; the screen draws the month its data was loaded for, so
  // stepping months never mixes one month's numbers with another's length.
  const wanted = (params.month ?? currentMonth()) as MonthKey;
  const { data, reload } = useLedger(() => load(params.id, wanted), null as Data | null);
  const [editing, setEditing] = useState<'default' | 'month' | null>(null);
  // The budget sheet; it closes before another sheet opens over the page.
  const [settings, setSettings] = useState(false);
  const [picking, setPicking] = useState<OverspendDebt | null>(null);
  const [covering, setCovering] = useState<CoverOption | null>(null);
  const [start, setStart] = useState<Paise | null>(null);
  const [tab, setTab] = useState<Tab>('entries');
  const [order, setOrder] = useState<Order>('date');
  const [filter, setFilter] = useState<Filter>(null);
  const [allPlaces, setAllPlaces] = useState(false);
  const [ordering, setOrdering] = useState(false);

  useEffect(() => {
    if (data && data.month !== wanted) {
      setFilter(null);
      void reload();
    }
  }, [wanted, data, reload]);

  const entries = data?.detail.entries ?? [];
  const shown = useMemo(
    () =>
      entries.filter(
        (e) =>
          !filter ||
          (filter.kind === 'place' && e.place.key === filter.id) ||
          (filter.kind === 'category' && e.categoryId === filter.id) ||
          (filter.kind === 'account' && e.account?.id === filter.id),
      ),
    [entries, filter],
  );
  const places = useMemo(() => groupBy(entries, (e) => e.place.key, (e) => e.place.name), [entries]);
  const accounts = useMemo(() => groupBy(entries.filter((e) => e.account), (e) => e.account!.id, (e) => e.account!.name), [entries]);

  if (!data) return null;

  const { month, category, line, detail, names } = data;
  const overall = params.id === 'overall';
  const categoryId = overall ? null : params.id;
  const income = category?.flow === 'income';
  const title = overall ? 'All spending' : (category?.name ?? 'Category');
  const style = categoryStyle(category);
  const setting = line?.setting ?? { default: null, override: null, limit: null };
  const left = daysLeft(month);
  const current = month === currentMonth();
  // Decision 0062: changing an existing every-month budget asks whether it starts now or next month.
  const choice =
    setting.default !== null
      ? startChoiceFor(data.changesFrom, current && setting.limit !== null ? { limit: setting.limit, own: setting.override !== null } : undefined)
      : undefined;
  const limit = !income && line?.limit != null ? line.limit : null;
  const daily = perDay(line, month);
  const stands = standout(detail.entries.map((e) => ({ ...e, counterparty: e.payee })));
  const total = overall && limit !== null ? line!.spent : detail.total;
  const projected = limit !== null && current && line?.pace ? line.pace.projected : null;
  const categoryName = (id: string) => names.get(id) ?? 'Category';
  const lastMonth = addMonths(month, -1);
  const childBudgets = data.subs.some((c) => c.limit !== null);
  // BUD-1: a category budgeted only through its sub-categories adds theirs up.
  const budgetedSubs = data.subs.filter((c) => c.limit !== null);
  const subLimit = !income && !overall && limit === null && budgetedSubs.length > 0 ? paise(budgetedSubs.reduce((sum, c) => sum + c.limit!, 0)) : null;
  const subSpent = paise(budgetedSubs.reduce((sum, c) => sum + c.spent, 0));
  const subPace = subLimit !== null ? budgetPace(subSpent, subLimit, data.elapsed) : null;
  const subDaily = subLimit !== null && left !== null && subSpent < subLimit ? paise(Math.floor((subLimit - subSpent) / left)) : null;
  const shortName = (id: string) => categoryName(id).split(' › ').at(-1)!;
  const budgetable = !income && !overall && category !== null && !category.system;

  async function edit(target: 'default' | 'month') {
    setSettings(false);
    const { proceed, start: from } = await askToReplaceBudgets(categoryId!, title);
    if (!proceed) return;
    setStart(from);
    setEditing(target);
  }

  async function save(target: 'default' | 'month', value: Paise | null, now = false) {
    setEditing(null);
    if (target === 'default') await setEveryMonthBudget(categoryId!, value, now);
    else await setBudget(month, categoryId!, value);
    if (value !== null) await requestNotificationPermission();
  }

  const goMonth = (n: number) => router.setParams({ month: addMonths(month, n) });

  const tree = detail.byCategory.length > 1;
  const metaFor = (e: BudgetEntry, withDate: boolean) =>
    [
      e.note ? e.place.name : e.payee && e.payee !== e.place.name ? e.payee : null,
      tree ? shortName(e.categoryId) : null,
      e.account?.name ?? null,
      withDate ? formatDate(e.occurredAt) : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen
        options={{
          title: '',
          headerRight:
            category && !category.system
              ? () => (
                  <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push(`/category/${category.id}`)}>
                    <Text style={styles.link}>Edit category</Text>
                  </Pressable>
                )
              : undefined,
        }}
      />
      <View style={styles.head}>
        {overall ? (
          <View style={styles.overallIcon}>
            <Feather name="pie-chart" size={24} color={colors.primary} />
          </View>
        ) : (
          <CategoryIcon category={category} size={48} />
        )}
        <View style={styles.grow}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.meta}>
            {formatMonth(month)}
            {left !== null ? ` · ${left === 1 ? 'last day' : `${left} days left`}` : ''}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={4} onPress={() => goMonth(-1)} style={styles.arrow}>
          <Feather name="chevron-left" size={18} color={colors.secondary} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          accessibilityState={{ disabled: current }}
          disabled={current}
          hitSlop={4}
          onPress={() => goMonth(1)}
          style={styles.arrow}
        >
          <Feather name="chevron-right" size={18} color={current ? colors.placeholder : colors.secondary} />
        </Pressable>
      </View>

      <MoneyCard>
        <View style={styles.heroRow}>
          <Text style={styles.heroLabel}>
            {income ? 'Came in' : 'Spent'} {current ? 'this month' : `in ${monthName(month)}`}
          </Text>
          {budgetable && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={limit !== null ? `Budget ${rupees(limit)}. Change the budget` : undefined}
              hitSlop={8}
              onPress={() => setSettings(true)}
              style={({ pressed }) => [styles.budgetButton, pressed && styles.budgetButtonPressed]}
            >
              <Text style={styles.budgetButtonText} numberOfLines={1}>
                {limit !== null
                  ? `Budget ${rupees(limit)}`
                  : childBudgets
                    ? 'Sub-category budgets'
                    : line?.inParentBudget
                      ? `In ${data.parentName}'s budget`
                      : 'Set a budget'}
              </Text>
              <Feather name={limit !== null ? 'edit-2' : 'chevron-right'} size={12} color={colors.heroAccent} />
            </Pressable>
          )}
        </View>
        <View style={styles.amountRow}>
          <Text style={[styles.heroBig, line?.pace?.status === 'over' && limit !== null && { color: colors.heroDanger }]} numberOfLines={1} adjustsFontSizeToFit>
            {rupees(total)}
          </Text>
          {limit !== null && !budgetable && <Text style={styles.heroOf}>of {rupees(limit)}</Text>}
        </View>
        {subLimit !== null && subPace !== null && (
          <>
            <ProgressBar onHero value={subSpent / subLimit} status={subPace.status} marker={data.elapsed} />
            <Text style={styles.heroMeta}>
              {rupees(subSpent)} of {rupees(subLimit)} in sub-category budgets. {paceText(subSpent, subLimit, current ? subPace : null, left, subDaily)}
              {total > subSpent ? ` ${rupees(paise(total - subSpent))} went to sub-categories without one.` : ''}
            </Text>
            <View style={styles.subList}>
              {budgetedSubs.map((c) => {
                const over = c.spent > c.limit!;
                return (
                  <Pressable
                    key={c.category!.id}
                    accessibilityRole="button"
                    onPress={() => router.push(`/budget/${c.category!.id}?month=${month}`)}
                    style={({ pressed }) => [styles.subRow, pressed && styles.budgetButtonPressed]}
                  >
                    <Text style={[styles.subName, styles.grow]} numberOfLines={1}>
                      {c.category!.name}
                    </Text>
                    <Text style={[styles.subAmount, over && { color: colors.heroDanger }]}>
                      {rupees(c.spent)} of {rupees(c.limit!)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
        {limit !== null && <PaceChart running={detail.running} limit={limit} month={month} projected={projected} status={line?.pace?.status ?? 'ok'} />}
        {limit !== null && <Text style={styles.heroMeta}>{paceText(line!.spent, limit, line!.pace, left, daily)}</Text>}
        {line && carryText(line, month) !== null && <Text style={styles.heroMeta}>{carryText(line, month)}.</Text>}
      </MoneyCard>

      <View accessibilityRole="tablist" style={styles.tabs}>
        {(['entries', 'insights'] as const).map((t) => (
          <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t && styles.tabTextOn]}>{t === 'entries' ? `Entries · ${entries.length}` : 'Insights'}</Text>
          </Pressable>
        ))}
        {tab === 'entries' && entries.length > 0 && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Order: ${ORDERS[order]}. Change`} hitSlop={8} onPress={() => setOrdering(true)} style={styles.orderButton}>
            <Text style={styles.orderText}>{ORDERS[order]}</Text>
            <Feather name="chevron-down" size={14} color={colors.muted} />
          </Pressable>
        )}
      </View>

      {tab === 'entries' ? (
        <>
          {entries.length === 0 ? (
            <Text style={styles.empty}>No entries {income ? 'came in' : 'counted here'} in {formatMonth(month)}.</Text>
          ) : (
            <>
              {(tree || places.length > 1 || accounts.length > 1) && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
                  <Pill label="All" selected={filter === null} onPress={() => setFilter(null)} />
                  {tree
                    ? detail.byCategory.map((c) => (
                        <Pill
                          key={`c${c.categoryId}`}
                          label={shortName(c.categoryId)}
                          selected={filter?.kind === 'category' && filter.id === c.categoryId}
                          onPress={() => setFilter({ kind: 'category', id: c.categoryId })}
                        />
                      ))
                    : places.length > 1 &&
                      places.slice(0, TOP).map((p) => (
                        <Pill key={`p${p.key}`} label={p.name} selected={filter?.kind === 'place' && filter.id === p.key} onPress={() => setFilter({ kind: 'place', id: p.key })} />
                      ))}
                  {!tree &&
                    accounts.length > 1 &&
                    accounts.map((a) => (
                      <Pill key={`a${a.key}`} label={a.name} selected={filter?.kind === 'account' && filter.id === a.key} onPress={() => setFilter({ kind: 'account', id: a.key })} />
                    ))}
                </ScrollView>
              )}
              {filter && (
                <Text style={styles.meta}>
                  {shown.length} {shown.length === 1 ? 'entry' : 'entries'} · {rupees(shown.reduce((sum, e) => sum + e.amount, 0))}
                </Text>
              )}
              {order === 'date' && shown.length > 0 && (
                <View style={styles.panel}>
                  {groupBy(shown, (e) => formatDay(e.occurredAt), (e) => formatDay(e.occurredAt), false).map((day, d) => (
                    <View key={day.key}>
                      <View style={[styles.dayHead, d > 0 && styles.divided]}>
                        <Text style={styles.dayText}>{day.name}</Text>
                        <Text style={styles.dayText}>{rupees(day.amount)}</Text>
                      </View>
                      {day.items.map((e) => (
                        <EntryRow key={e.key} entry={e} meta={metaFor(e, false)} divided />
                      ))}
                    </View>
                  ))}
                </View>
              )}
              {order === 'place' &&
                groupBy(shown, (e) => e.place.key, (e) => e.place.name).map((p) => (
                  <View key={p.key} style={styles.panel}>
                    <View style={styles.placeHead}>
                      <Initial name={p.name} size={36} />
                      <View style={styles.grow}>
                        <View style={styles.between}>
                          <Text style={styles.name} numberOfLines={1}>
                            {p.name}
                          </Text>
                          <Text style={styles.amount}>{rupees(p.amount)}</Text>
                        </View>
                        <Text style={styles.note2}>
                          {p.count} {p.count === 1 ? 'entry' : 'entries'}
                          {detail.total > 0 ? ` · ${percent(p.amount / detail.total)}` : ''}
                        </Text>
                      </View>
                    </View>
                    {p.items.map((e) => (
                      <EntryRow key={e.key} entry={e} meta={metaFor(e, true)} divided compact />
                    ))}
                  </View>
                ))}
              {order === 'biggest' && (
                <View style={styles.panel}>
                  {[...shown]
                    .sort((a, b) => b.amount - a.amount)
                    .map((e, i) => (
                      <EntryRow key={e.key} entry={e} meta={metaFor(e, true)} divided={i > 0} />
                    ))}
                </View>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <View style={styles.tiles}>
            {daily !== null && <Tile label="Safe to spend" value={`${rupees(daily)} a day`} note={`${rupees(limit! - line!.spent)} for ${left} ${left === 1 ? 'day' : 'days'}`} />}
            {projected !== null && (
              <Tile
                label="At this pace"
                value={`Ends near ${rupees(projected)}`}
                note={projected > limit! ? `${rupees(projected - limit!)} over` : `${rupees(limit! - projected)} to spare`}
                warn={projected > limit!}
              />
            )}
            {stands && <Tile label="Biggest entry" value={`${percent(stands.share)} of it`} note={`Without it: ${rupees(stands.without)}`} onPress={() => router.push(`/transaction/${stands.item.transactionId}`)} />}
            {detail.lastMonthByNow !== null && (
              <Tile
                label={`By ${new Date().getDate()} ${shortMonth(lastMonth)}`}
                value={rupees(detail.lastMonthByNow)}
                note={
                  detail.lastMonthByNow === 0
                    ? `Nothing ${income ? 'came in' : 'spent'} by then`
                    : `${rupees(Math.abs(total - detail.lastMonthByNow))} ${total >= detail.lastMonthByNow ? 'more' : 'less'} now`
                }
              />
            )}
          </View>

          <SectionTitle>Last 6 months</SectionTitle>
          <History history={detail.history} color={overall ? colors.primary : style.color} />
          <Text style={styles.meta}>
            {detail.previousAverage > 0
              ? `The 3 months before averaged ${rupees(detail.previousAverage)}. ${
                  detail.total >= detail.previousAverage
                    ? `This month is ${rupees(detail.total - detail.previousAverage)} more.`
                    : `This month is ${rupees(detail.previousAverage - detail.total)} less.`
                }`
              : `Nothing ${income ? 'came in' : 'spent'} here in the 3 months before.`}
          </Text>

          {detail.total > 0 && (
            <>
              <SectionTitle>Where it went</SectionTitle>
              <View style={[styles.panel, styles.padded]}>
                {tree && (
                  <>
                    <View style={styles.stack}>
                      {detail.byCategory
                        .filter((c) => c.amount > 0)
                        .map((c, i) => (
                          <View key={c.categoryId} style={{ flex: c.amount, backgroundColor: SPLIT[i % SPLIT.length]!(colors, style.color) }} />
                        ))}
                    </View>
                    {detail.byCategory.map((c, i) => (
                      <Pressable key={c.categoryId} accessibilityRole="button" onPress={() => router.push(`/budget/${c.categoryId}?month=${month}`)} style={styles.splitRow}>
                        <View style={[styles.dot, { backgroundColor: SPLIT[i % SPLIT.length]!(colors, style.color) }]} />
                        <Text style={[styles.label, styles.grow]} numberOfLines={1}>
                          {categoryName(c.categoryId)}
                        </Text>
                        <Text style={styles.rowAmount}>
                          {rupees(c.amount)} · {percent(c.amount / detail.total)}
                        </Text>
                      </Pressable>
                    ))}
                    <View style={styles.rule} />
                  </>
                )}
                {(allPlaces ? places : places.slice(0, TOP)).map((p) => (
                  <Pressable
                    key={p.key}
                    accessibilityRole="button"
                    onPress={() => {
                      setFilter({ kind: 'place', id: p.key });
                      setOrder('date');
                      setTab('entries');
                    }}
                    style={styles.placeRow}
                  >
                    <View style={styles.between}>
                      <Text style={[styles.label, styles.grow]} numberOfLines={1}>
                        {p.name} · {p.count}×
                      </Text>
                      <Text style={styles.rowAmount}>{rupees(p.amount)}</Text>
                    </View>
                    <View style={styles.shareTrack}>
                      <View style={[styles.shareFill, { width: `${Math.max(2, Math.min(100, (p.amount / detail.total) * 100))}%`, backgroundColor: overall ? colors.primary : style.color }]} />
                    </View>
                  </Pressable>
                ))}
                {!allPlaces && places.length > TOP && (
                  <Pressable accessibilityRole="button" onPress={() => setAllPlaces(true)} style={styles.more}>
                    <Text style={styles.link}>Show all {places.length} places</Text>
                  </Pressable>
                )}
              </View>
            </>
          )}

          {!income && current && (
            <>
              <SectionTitle>Still to come this month</SectionTitle>
              {detail.stillDue.length === 0 ? (
                <Text style={styles.meta}>No recurring payments here are due before {formatDate(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).toISOString())}.</Text>
              ) : (
                <View style={styles.panel}>
                  {detail.stillDue.map((r, i) => (
                    <Pressable key={r.id} accessibilityRole="button" onPress={() => router.push(`/recurring/${r.id}`)} style={[styles.budgetRow, i > 0 && styles.divided]}>
                      <View style={styles.grow}>
                        <Text style={styles.name}>{r.name}</Text>
                        <Text style={styles.note2}>Due {formatDate(`${r.due}T12:00:00`)}</Text>
                      </View>
                      <Text style={styles.amount}>{rupees(r.amount, r.currency)}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}

          {overall && (
            <Text style={styles.meta}>
              {line?.limit != null
                ? `Your total budget is the sum of your category budgets.${(data.outside ?? 0) > 0 ? ` ${rupees(data.outside)} went to categories without one.` : ''}`
                : 'Set budgets on the categories you want to track. Your total budget is their sum.'}
            </Text>
          )}
        </>
      )}

      <Sheet visible={ordering} onClose={() => setOrdering(false)} title="Order entries">
        <View style={styles.settings}>
          {(Object.keys(ORDERS) as Order[]).map((key, i) => (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ selected: order === key }}
              onPress={() => {
                setOrder(key);
                setOrdering(false);
              }}
              style={({ pressed }) => [styles.orderRow, i > 0 && styles.divided, pressed && styles.pressed]}
            >
              <Text style={[styles.label, styles.grow]}>{ORDERS[key]}</Text>
              {order === key && <Feather name="check" size={18} color={colors.primary} />}
            </Pressable>
          ))}
        </View>
      </Sheet>
      <Sheet visible={settings} onClose={() => setSettings(false)} title={`${title} budget`}>
        <BudgetSettings
          data={data}
          onEdit={(target) => void edit(target)}
          onPick={(debt) => {
            setSettings(false);
            setPicking(debt);
          }}
          onCover={setCovering}
          onClose={() => setSettings(false)}
        />
      </Sheet>
      <CoverSheet option={covering} onClose={() => setCovering(null)} onCover={(option) => void coverOverspend(option)} />
      <SpreadSheet
        visible={picking !== null}
        amount={picking?.left ?? paise(0)}
        value={picking?.spread ?? null}
        onPick={(spread) => {
          const debt = picking!;
          setPicking(null);
          void changeOverspend(debt, spread);
        }}
        onClose={() => setPicking(null)}
      />
      <BudgetSheet
        visible={editing === 'default'}
        title={`${title}: every month`}
        note={defaultNote(data, setting, choice !== undefined)}
        value={setting.default ?? start}
        removeLabel={setting.default !== null ? 'Remove budget' : undefined}
        startChoice={choice}
        onSave={(value, now) => save('default', value, now)}
        onClose={() => setEditing(null)}
      />
      <BudgetSheet
        visible={editing === 'month'}
        title={`${title}: ${monthName(month)} only`}
        note={setting.default !== null ? `Other months stay at ${rupees(setting.default)}.` : 'Other months stay without a budget.'}
        value={setting.override ?? setting.default ?? start}
        removeLabel={setting.override !== null ? (setting.default !== null ? `Reset to ${rupees(setting.default)}` : 'Remove for this month') : undefined}
        onSave={(value) => save('month', value)}
        onClose={() => setEditing(null)}
      />
    </ScrollView>
  );
}

/** Colours for the sub-category split: the category's own first, then the app's neutrals. */
const SPLIT: ((colors: ReturnType<typeof useColors>, own: string) => string)[] = [
  (_, own) => own,
  (c) => c.primary,
  (c) => c.warning,
  (c) => c.secondary,
  (c) => c.muted,
  (c) => c.placeholder,
];

/** Groups entries by a key, largest total first, or in the entries' own order (newest first). */
function groupBy(entries: readonly BudgetEntry[], keyOf: (e: BudgetEntry) => string, nameOf: (e: BudgetEntry) => string, biggestFirst = true) {
  const groups = new Map<string, { key: string; name: string; amount: number; count: number; items: BudgetEntry[] }>();
  for (const e of entries) {
    const key = keyOf(e);
    const group = groups.get(key) ?? { key, name: nameOf(e), amount: 0, count: 0, items: [] };
    group.amount += e.amount;
    group.count += 1;
    group.items.push(e);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  return biggestFirst ? list.sort((a, b) => b.amount - a.amount) : list;
}

/**
 * BUD-2 and BUD-3 (decision 0038): spending through the month as a line,
 * against an even pace to the budget, with where today's pace ends dotted on.
 */
function PaceChart(props: { running: Paise[]; limit: Paise; month: MonthKey; projected: Paise | null; status: 'ok' | 'pace' | 'over' }) {
  const colors = useColors();
  const styles = useStyles();
  const days = daysInMonth(props.month);
  const running = props.running.slice(0, days);
  const today = running.length;
  const color = props.status === 'over' ? colors.heroDanger : props.status === 'pace' ? colors.heroWarning : colors.heroAccent;
  // Point 0 is the start of the 1st; point d is the end of day d.
  const spent = [0, ...running, ...Array.from({ length: days - today }, () => null)];
  const even = Array.from({ length: days + 1 }, (_, d) => Math.round((props.limit * d) / days));
  const budget = Array.from({ length: days + 1 }, () => props.limit);
  const end = props.projected;
  const last = running.at(-1) ?? 0;
  const ahead =
    end !== null && today < days
      ? Array.from({ length: days + 1 }, (_, d) => (d < today ? null : Math.round(last + ((end - last) * (d - today)) / (days - today))))
      : [];
  return (
    <View style={styles.chartBox}>
      <LineChart
        height={96}
        label={`Spent ${rupees(last)} by day ${today} of ${days}, against an even pace to ${rupees(props.limit)}`}
        series={[
          { values: budget, color: `${colors.heroMuted}55`, thickness: 1 },
          { values: even, color: `${colors.heroMuted}99`, thickness: 1.5 },
          ...(ahead.length ? [{ values: ahead, color: `${color}88`, thickness: 2 }] : []),
          { values: spent, color, thickness: 2.5 },
        ]}
      />
      <View style={styles.legend}>
        <Legend color={color} label="You" />
        <Legend color={`${colors.heroMuted}99`} label="Even pace" />
        <Legend color={`${colors.heroMuted}55`} label="Budget" />
      </View>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendLine, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

function Tile(props: { label: string; value: string; note: string; warn?: boolean; onPress?: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole={props.onPress ? 'button' : undefined} disabled={!props.onPress} onPress={props.onPress} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Text style={styles.note2}>{props.label}</Text>
      <Text style={[styles.tileValue, props.warn && styles.warnText]} numberOfLines={2}>
        {props.value}
      </Text>
      <Text style={styles.note2}>{props.note}</Text>
    </Pressable>
  );
}

/** A small filter pill, lighter than a Chip so the row doesn't crowd the entries. */
function Pill(props: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: props.selected }} hitSlop={4} onPress={props.onPress} style={[styles.pill, props.selected && styles.pillOn]}>
      <Text style={[styles.pillText, props.selected && styles.pillTextOn]} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
}

/** One entry, named by its place (BUD-3), with the payee as the bank wrote it underneath when that differs. */
function EntryRow({ entry, meta, divided, compact }: { entry: BudgetEntry; meta: string; divided?: boolean; compact?: boolean }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/transaction/${entry.transactionId}`)}
      style={({ pressed }) => [styles.entry, compact && styles.entryCompact, divided && styles.divided, pressed && styles.pressed]}
    >
      {!compact && <Initial name={entry.place.name} size={36} />}
      <View style={styles.grow}>
        <Text style={styles.name} numberOfLines={1}>
          {entry.note ?? entry.place.name}
        </Text>
        {meta !== '' && (
          <Text style={styles.note2} numberOfLines={1}>
            {meta}
          </Text>
        )}
      </View>
      <Text style={[styles.amount, entry.amount < 0 && styles.refund]}>{entry.amount < 0 ? `+${rupees(-entry.amount)}` : rupees(entry.amount)}</Text>
    </Pressable>
  );
}

/**
 * BUD-5 (decision 0034): an overspend still to come off later budgets, with
 * Change (as needed, or spread over 2 to 6 months) and Stop carrying the rest.
 * Both apply from next month; what already came off stays as it was.
 */
function OverspendRow({ debt, onChange }: { debt: OverspendDebt; onChange: () => void }) {
  const styles = useStyles();
  const stop = () =>
    Alert.alert('Stop carrying the rest?', `${rupees(debt.left)} of ${monthName(debt.from)}'s overspend won't come off any later budget. What already came off stays as it was.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Stop', style: 'destructive', onPress: () => void stopOverspend(debt) },
    ]);
  return (
    <View style={styles.panel}>
      <View style={styles.budgetRow}>
        <View style={styles.grow}>
          <Text style={styles.name}>{rupees(debt.left)} still to come off</Text>
          <Text style={styles.note2}>
            From {monthName(debt.from)}'s overspend, {spreadText(debt.spread)}
            {debt.clearsBy ? `, through ${monthName(debt.clearsBy)}` : ', once a month has a budget for it'}.
          </Text>
        </View>
      </View>
      <View style={[styles.budgetRow, styles.divided, styles.actions]}>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onChange}>
          <Text style={styles.link}>Change</Text>
        </Pressable>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={stop}>
          <Text style={styles.link}>Stop carrying the rest</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * BUD-1, BUD-5 and BUD-6 (decision 0041): everything about one budget, opened
 * from the amount on the money card: every month and this month only, how
 * sub-categories count, carry-over, overspends still coming off, and covering
 * this month's overspend from other sub-categories.
 */
function BudgetSettings(props: {
  data: Data;
  onEdit: (target: 'default' | 'month') => void;
  onPick: (debt: OverspendDebt) => void;
  onCover: (option: CoverOption) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { month, line, category, subs, cover, parentName } = props.data;
  const setting = line?.setting ?? { default: null, override: null, limit: null };
  const current = month === currentMonth();
  const name = category?.name ?? 'Category';
  const budgeted = subs.filter((c) => c.limit !== null);
  const carry = line ? carryText(line, month) : null;
  const debts = current && line ? line.overspends.filter((d) => d.left > 0) : [];
  const open = (id: string) => {
    props.onClose();
    router.push(`/budget/${id}?month=${month}`);
  };
  const coverIt = (option: CoverOption) => {
    props.onClose();
    props.onCover(option);
  };
  return (
    <ScrollView contentContainerStyle={styles.settings}>
      {line?.inParentBudget && <Text style={styles.meta}>Counted in {parentName}'s budget. A budget here replaces {parentName}'s, so you can budget each sub-category.</Text>}
      {budgeted.length > 0 && (
        <>
          <Text style={styles.meta}>
            {name}'s budget is its sub-category budgets added up. A budget on {name} itself replaces them.
          </Text>
          <View style={styles.panel}>
            {budgeted.map((c, i) => (
              <Pressable key={c.category!.id} accessibilityRole="button" onPress={() => open(c.category!.id)} style={({ pressed }) => [styles.budgetRow, i > 0 && styles.divided, pressed && styles.pressed]}>
                <View style={styles.grow}>
                  <Text style={styles.name}>{c.category!.name}</Text>
                  <Text style={styles.note2}>{rupees(c.spent)} spent</Text>
                </View>
                <Text style={styles.amount}>{rupees(c.limit!)}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {cover && (
        <View style={styles.panel}>
          <View style={styles.budgetRow}>
            <View style={styles.grow}>
              <Text style={styles.name}>{rupees(cover.over)} over</Text>
              <Text style={styles.note2}>
                {coverNames(cover)} {cover.from.length === 1 ? 'has' : 'have'} money left this month and can cover {cover.total < cover.over ? `${rupees(cover.total)} of it` : 'it'}.
              </Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={() => coverIt(cover)} style={({ pressed }) => [styles.budgetRow, styles.divided, pressed && styles.pressed]}>
            <Text style={styles.link}>Cover {rupees(cover.total)} from {coverNames(cover)}</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.panel}>
        <BudgetRow
          title="Every month"
          note={
            setting.default === null
              ? 'No budget yet. It applies to every month unless you change one'
              : props.data.changesFrom > currentMonth()
                ? `A change starts in ${monthName(props.data.changesFrom)}, or now if you choose`
                : 'Applies to every month unless you change one'
          }
          amount={setting.default}
          onPress={() => props.onEdit('default')}
        />
        <BudgetRow
          title={`${monthName(month)} only`}
          note={
            setting.override === null
              ? `Change ${monthName(month)} without touching other months`
              : `${setting.default === null ? 'Set' : setting.override < setting.default ? 'Lower' : 'Higher'} this month${setting.default !== null ? ` · reset to ${rupees(setting.default)}` : ''}`
          }
          amount={setting.override}
          divided
          onPress={() => props.onEdit('month')}
        />
      </View>
      {carry !== null && <Text style={styles.meta}>{carry}.</Text>}
      {debts.length > 0 && <SectionTitle>Overspends coming off</SectionTitle>}
      {debts.map((d) => (
        <OverspendRow key={d.id} debt={d} onChange={() => props.onPick(d)} />
      ))}
      {carry === null && current && line?.limit != null && (
        <Text style={styles.meta}>What's left at the month's end can carry into {monthName(addMonths(month, 1))} from the month review.</Text>
      )}
    </ScrollView>
  );
}

function paceText(spent: Paise, limit: Paise, pace: Pace | null, left: number | null, daily: Paise | null): string {
  if (spent > limit) return `Over by ${rupees(paise(spent - limit))}.`;
  const remaining = `${rupees(paise(limit - spent))} left${left !== null ? ` for ${left} ${left === 1 ? 'day' : 'days'}` : ''}`;
  const perDay = daily !== null ? `, about ${rupees(daily)} a day` : '';
  const ahead = pace && left !== null ? ` At this pace the month ends near ${rupees(pace.projected)}.` : '';
  return `${remaining}${perDay}.${ahead}`;
}

function BudgetRow(props: { title: string; note: string; amount: Paise | null; divided?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={({ pressed }) => [styles.budgetRow, props.divided && styles.divided, pressed && styles.pressed]}>
      <View style={styles.grow}>
        <Text style={styles.name}>{props.title}</Text>
        <Text style={styles.note2}>{props.note}</Text>
      </View>
      {props.amount !== null ? <Text style={styles.amount}>{rupees(props.amount)}</Text> : <Text style={styles.link}>Set</Text>}
    </Pressable>
  );
}

/** Six bars, oldest first, the last one in the category's colour. */
function History({ history, color }: { history: { month: MonthKey; total: Paise }[]; color: string }) {
  const colors = useColors();
  const styles = useStyles();
  const max = Math.max(1, ...history.map((h) => h.total));
  return (
    <View style={styles.chart} accessible accessibilityLabel={history.map((h) => `${formatMonth(h.month)} ${rupees(h.total)}`).join(', ')}>
      {history.map((h, i) => {
        const current = i === history.length - 1;
        return (
          <View key={h.month} style={styles.column}>
            <Text style={[styles.barLabel, current && { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>
              {h.total > 0 ? rupees(h.total) : ''}
            </Text>
            <View style={styles.barTrack}>
              <View style={[styles.bar, { height: `${Math.max(2, (Math.max(0, h.total) / max) * 100)}%`, backgroundColor: current ? color : colors.track }]} />
            </View>
            <Text style={[styles.barMonth, current && { color: colors.text }]}>{shortMonth(h.month)}</Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  heroBig: { fontSize: 32, fontWeight: '700', color: colors.heroText, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  heroMeta: { fontSize: 13, color: colors.heroMuted, lineHeight: 19 },
  heroLabel: { flex: 1, fontSize: 13, color: colors.heroMuted },
  heroOf: { fontSize: 15, color: colors.heroMuted, fontVariant: ['tabular-nums'] },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  subList: { gap: 2 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  subName: { fontSize: 13, color: colors.heroText },
  subAmount: { fontSize: 13, color: colors.heroMuted, fontVariant: ['tabular-nums'] },
  container: { paddingHorizontal: 20, paddingBottom: 48, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  overallIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: colors.primarySurface, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  empty: { fontSize: 14, color: colors.muted, textAlign: 'center', paddingVertical: 24 },
  chartBox: { gap: 6 },
  legend: { flexDirection: 'row', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLine: { width: 14, height: 3, borderRadius: 2 },
  legendText: { fontSize: 11, color: colors.heroMuted },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  tab: { minHeight: 40, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -StyleSheet.hairlineWidth },
  tabOn: { borderBottomColor: colors.primary },
  tabText: { fontSize: 14, color: colors.muted, fontWeight: '500' },
  tabTextOn: { color: colors.text, fontWeight: '600' },
  orderButton: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto', minHeight: 40 },
  orderText: { fontSize: 13, color: colors.muted, fontWeight: '500' },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 4 },
  filters: { gap: 6 },
  pill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
  pillOn: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  pillText: { fontSize: 13, color: colors.secondary },
  pillTextOn: { color: colors.primary, fontWeight: '600' },
  dayHead: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8, backgroundColor: colors.subtle },
  dayText: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] },
  panel: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  padded: { padding: 16, gap: 10 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10 },
  entryCompact: { paddingLeft: 62, minHeight: 52 },
  placeHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  refund: { color: colors.primary },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexBasis: '47%', flexGrow: 1, padding: 14, gap: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  tileValue: { fontSize: 17, fontWeight: '700', color: colors.text },
  warnText: { color: colors.warning },
  stack: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 2 },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  placeRow: { gap: 6, paddingVertical: 4 },
  shareTrack: { height: 4, borderRadius: 2, backgroundColor: colors.track },
  shareFill: { height: 4, borderRadius: 2 },
  settings: { gap: 10, paddingBottom: 8 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  budgetButton: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 28, maxWidth: '60%', paddingHorizontal: 10, borderRadius: 14, backgroundColor: colors.heroTrack },
  budgetButtonPressed: { opacity: 0.8 },
  budgetButtonText: { fontSize: 13, fontWeight: '600', color: colors.heroText, fontVariant: ['tabular-nums'] },
  budgetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  actions: { minHeight: 48, gap: 24 },
  pressed: { backgroundColor: colors.pressed },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  note2: { fontSize: 12, color: colors.muted, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chart: { flexDirection: 'row', gap: 8, height: 140, paddingHorizontal: 4 },
  column: { flex: 1, alignItems: 'center', gap: 6 },
  barLabel: { fontSize: 10, color: colors.muted, fontVariant: ['tabular-nums'] },
  barTrack: { flex: 1, width: '70%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 6 },
  barMonth: { fontSize: 12, color: colors.muted },
  label: { fontSize: 14, color: colors.text },
  rowAmount: { fontSize: 14, color: colors.text, fontVariant: ['tabular-nums'] },
}));
