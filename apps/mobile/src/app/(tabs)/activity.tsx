import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import {
  addDays,
  addMonths,
  answerAsk,
  askRange,
  currencyInfo,
  dateKey,
  monthBounds,
  monthOf,
  startOfDate,
  type AskItem,
  type AskQuery,
  type CurrencyCode,
  type DateKey,
  type MonthKey,
} from '@money-plant/core';
import { AnswerCard, AskBox } from '@/components/ask-card';
import { FilterSheet, NO_FILTERS, activeChips, passes, type ActivityFilters, type FilterContext } from '@/components/activity-filters';
import { formatAmount, formatDay, formatMonth, formatSummary } from '@/components/format';
import { useAiOn } from '@/components/explain-card';
import { OfflineNote } from '@/components/offline-note';
import { TransactionItem, transactionTitle } from '@/components/transaction-item';
import { Card, Chip, Chips, figures, makeStyles, radius, useColors } from '@/components/ui';
import { useAiWaiting } from '@/lib/ai-categorise';
import { askMoney, type Asked } from '@/lib/ask-money';
import { affordParams, readAffordQuestion } from '@/lib/afford-question';
import { isAffordQuestion } from '@money-plant/core';
import { flatten, listCategories, type CategoryNode } from '@/lib/categories';
import { homeConverter } from '@/lib/home-money';
import { listAccountBalances, listTransactions, type AccountBalance, type TransactionRow } from '@/lib/ledger';
import { useLedger } from '@/lib/use-ledger';
import { useSync } from '@/lib/use-sync';

/** The entries a view reads: ISO times, `to` exclusive. */
interface Range {
  from: string;
  to: string;
}

/**
 * The month shown, or the filter's dates when it has any. A date left unset
 * means the start or end of the other date's month, so every read has both
 * ends and nothing loads the whole ledger.
 */
function rangeOf(month: MonthKey, f: Pick<ActivityFilters, 'from' | 'to'>): Range {
  if (f.from === null && f.to === null) {
    const { start, end } = monthBounds(month);
    return { from: start, to: end };
  }
  const monthOfKey = (key: DateKey) => key.slice(0, 7) as MonthKey;
  return {
    from: f.from !== null ? startOfDate(f.from).toISOString() : monthBounds(monthOfKey(f.to!)).start,
    to: f.to !== null ? startOfDate(addDays(f.to, 1)).toISOString() : monthBounds(monthOfKey(f.from!)).end,
  };
}

const sameRange = (a: Range, b: Range) => a.from === b.from && a.to === b.to;

/**
 * The range's entries, each category's parent, each entry's amount in the
 * home currency at its own day's rate (decision 0017; null while the rate
 * isn't known), and the categories that aren't spending (BUD-1).
 */
async function load(range: Range) {
  const [rows, tree] = await Promise.all([listTransactions(range), listCategories()]);
  const converter = await homeConverter(rows.flatMap((r) => r.legs.slice(0, 1).map((leg) => ({ currency: leg.currency, occurredAt: r.tx.occurredAt }))));
  const homes = new Map<string, number | null>();
  const sizes = new Map<string, number | null>();
  for (const row of rows) {
    const leg = row.legs[0];
    const home = leg ? converter.toHome(leg.amount, leg.currency, row.tx.occurredAt) : 0;
    homes.set(row.tx.id, home);
    sizes.set(row.tx.id, home === null ? null : Math.abs(home));
  }
  const all = flatten(tree);
  const context: FilterContext = { parents: new Map(all.map((c) => [c.id, c.parentId])), sizes };
  const notSpending = new Set(all.filter((c) => c.flow === 'moved').map((c) => c.id));
  return { rows, range, tree, context, homes, notSpending };
}

type Loaded = Awaited<ReturnType<typeof load>>;

/** Minor units as the number a person types, "1250.5", without floating point. */
function plainAmount(amount: number, currency: CurrencyCode): string {
  const { decimals } = currencyInfo(currency);
  if (decimals === 0) return String(amount);
  const unit = 10 ** decimals;
  const fraction = String(amount % unit).padStart(decimals, '0').replace(/0+$/, '');
  return `${Math.floor(amount / unit)}${fraction ? `.${fraction}` : ''}`;
}

/**
 * Whether an entry matches the search: its payee, category, note or amount,
 * typed plainly ("1250") or as shown ("₹1,250"). Only the loaded month or
 * dates are searched, so a search never reads the whole ledger.
 */
function matchesQuery(row: TransactionRow, query: string): boolean {
  if (!query) return true;
  const leg = row.legs[0];
  const amount = Math.abs(leg?.amount ?? 0);
  const amounts = leg ? [plainAmount(amount, leg.currency), formatAmount(amount, leg.currency)] : [];
  return [transactionTitle(row), row.category?.name ?? '', row.tx.note ?? '', ...amounts].join(' ').toLowerCase().includes(query);
}

/**
 * Money spent and money in, in the home currency: spends and income only,
 * never transfers, loans or money moved to investments or cash (BUD-1). A
 * refund on a spend counts against it. `unpriced` counts entries left out
 * while their rate is unknown.
 */
function flows(rows: readonly TransactionRow[], data: Pick<Loaded, 'homes' | 'notSpending'>) {
  let moneyIn = 0;
  let moneyOut = 0;
  let unpriced = 0;
  for (const row of rows) {
    const { kind, id } = row.tx;
    if (kind !== 'income' && kind !== 'expense') continue;
    if (row.category && data.notSpending.has(row.category.id)) continue;
    const home = data.homes.get(id) ?? null;
    if (home === null) {
      unpriced += 1;
      continue;
    }
    if (kind === 'income' && home > 0) moneyIn += home;
    else if (kind === 'expense') moneyOut -= home;
  }
  return { moneyIn, moneyOut, unpriced };
}

/** The biggest source of money in, and how many others: "Salary and 2 more". */
function incomeSources(rows: readonly TransactionRow[], homes: Loaded['homes']): string | null {
  const byName = new Map<string, number>();
  for (const row of rows) {
    const home = homes.get(row.tx.id) ?? 0;
    if (row.tx.kind !== 'income' || home <= 0) continue;
    const name = row.category?.name ?? transactionTitle(row);
    byName.set(name, (byName.get(name) ?? 0) + home);
  }
  const names = [...byName].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  if (names.length === 0) return null;
  return names.length === 1 ? names[0]! : `${names[0]} and ${names.length - 1} more`;
}

/** Days of the month counted so far: all of a past month, up to today for this one. */
function daysSoFar(month: MonthKey, thisMonth: MonthKey): number {
  if (month === thisMonth) return new Date().getDate();
  const [year, m] = month.split('-').map(Number) as [number, number];
  return new Date(year, m, 0).getDate();
}

/** Groups entries, already newest first, by their day, with each day's money spent and in. */
function byDay(rows: readonly TransactionRow[], data: Pick<Loaded, 'homes' | 'notSpending'>) {
  const sections: { title: string; data: TransactionRow[] }[] = [];
  for (const row of rows) {
    const title = formatDay(row.tx.occurredAt);
    const last = sections[sections.length - 1];
    if (last?.title === title) last.data.push(row);
    else sections.push({ title, data: [row] });
  }
  return sections.map((section) => ({ ...section, ...flows(section.data, data) }));
}

/** The entries a question reads: its dates, or the last 12 months (AI-2). */
function askLoadRange(query: AskQuery, today: DateKey): Range {
  const { from, to } = askRange(query, today);
  return { from: startOfDate(from).toISOString(), to: startOfDate(addDays(to, 1)).toISOString() };
}

/** An entry as a question's answer reads it, in the home currency (AI-2). */
function askItem(row: TransactionRow, data: Pick<Loaded, 'homes' | 'notSpending' | 'context'>): AskItem {
  const categoryId = row.category?.id ?? null;
  return {
    id: row.tx.id,
    day: dateKey(new Date(row.tx.occurredAt)),
    kind: row.tx.kind,
    home: data.homes.get(row.tx.id) ?? null,
    categoryId,
    categoryParentId: categoryId ? (data.context.parents.get(categoryId) ?? null) : null,
    categoryName: row.category?.name ?? '',
    spending: !(categoryId && data.notSpending.has(categoryId)),
    accountIds: row.tx.postings.map((p) => p.accountId),
    ownAccountId: row.legs[0]?.accountId ?? null,
    payee: transactionTitle(row),
    note: row.tx.note ?? '',
  };
}

type Quick = 'all' | 'expense' | 'income' | 'review';

const QUICK: { key: Quick; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'expense', label: 'Spends' },
  { key: 'income', label: 'Money in' },
];

/**
 * HOME-2: one month of entries, newest first and grouped by day, with the
 * month picked by arrows, quick chips for spends, money in and entries to
 * review, and a filter sheet for dates, type, account, category, amount and
 * source. Only the month, or the filter's dates, is read from the database,
 * and search looks only within it. The month's money spent and in, and each
 * day's, are in the home currency. While the AI is on, a line says how many
 * shops wait for it.
 */
export default function Activity() {
  const colors = useColors();
  const styles = useStyles();
  const [month, setMonth] = useState<MonthKey>(() => monthOf(new Date()));
  const [filters, setFilters] = useState<ActivityFilters>(NO_FILTERS);
  const [filtering, setFiltering] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState<Asked | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const aiOn = useAiOn();
  const waiting = useAiWaiting();
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  const today = dateKey(new Date());
  const range = asked ? askLoadRange(asked.query, today) : rangeOf(month, filters);
  const { data, reload } = useLedger(
    () => load(range),
    {
      rows: [] as TransactionRow[],
      range: null as Range | null,
      tree: [] as CategoryNode[],
      context: { parents: new Map(), sizes: new Map() } as FilterContext,
      homes: new Map<string, number | null>(),
      notSpending: new Set<string>(),
    },
    'activity',
  );
  const { refresh, refreshing, syncError } = useSync();
  const thisMonth = monthOf(new Date());
  const custom = asked !== null || filters.from !== null || filters.to !== null;

  // useLedger reloads on focus and on ledger changes; another month or date range needs a reload too.
  useEffect(() => {
    void reload();
  }, [range.from, range.to, reload]);

  // The account picker lists balances, read only when the filters open.
  useEffect(() => {
    if (filtering) listAccountBalances().then(setAccounts, () => {});
  }, [filtering]);

  // A preview for dates other than the ones loaded isn't known until they are applied.
  const count = (f: ActivityFilters) =>
    data.range && sameRange(rangeOf(month, f), data.range) ? data.rows.filter((row) => passes(row, f, data.context)).length : null;

  // AI-2: a question's answer, worked out from the loaded entries; the list shows the entries behind it.
  const answer = useMemo(() => (asked ? answerAsk(data.rows.map((row) => askItem(row, data)), asked.query, today) : null), [asked, data, today]);
  const groupName = useMemo(() => {
    const categories = new Map(flatten(data.tree).map((c) => [c.id, c.name]));
    const accounts = new Map(data.rows.flatMap((row) => row.legs.map((leg) => [leg.accountId, leg.accountName] as const)));
    return (key: string) => {
      if (!asked) return key;
      if (asked.query.groupBy === 'payee') return answer?.groups.find((g) => g.key === key)?.label ?? key;
      return categories.get(key) ?? accounts.get(key) ?? asked.names.get(key) ?? '';
    };
  }, [asked, answer, data]);

  const ask = async (question: string) => {
    setAskBusy(true);
    try {
      // HOME-6: "can I afford ..." opens the forecast's what-if instead of a search.
      if (isAffordQuestion(question)) {
        const draft = await readAffordQuestion(question);
        router.push({ pathname: '/safe-to-spend', params: affordParams(draft) });
        return;
      }
      const result = await askMoney(question);
      setAsked(result);
      setFocus(null);
      setSearching(false);
      setQuery('');
    } catch {
      // Reading the ledger failed: the question stays in the box to try again.
    } finally {
      setAskBusy(false);
    }
  };

  const { sections, totals, sources, toReview } = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (asked && answer) {
      const ids = new Set(focus ? (answer.groups.find((g) => g.key === focus)?.ids ?? answer.ids) : answer.ids);
      return { sections: byDay(data.rows.filter((row) => ids.has(row.tx.id)), data), totals: flows([], data), sources: null, toReview: 0 };
    }
    const shown = data.rows.filter((row) => passes(row, filters, data.context) && matchesQuery(row, q));
    // The totals leave out the type filter: picking Spends narrows the list,
    // but money in keeps its total instead of reading zero.
    const counted = filters.kind === 'all' ? shown : data.rows.filter((row) => passes(row, { ...filters, kind: 'all' }, data.context) && matchesQuery(row, q));
    return {
      sections: byDay(shown, data),
      totals: flows(counted, data),
      sources: incomeSources(counted, data.homes),
      toReview: data.rows.filter((row) => row.tx.status === 'pending').length,
    };
  }, [data, filters, query, asked, answer, focus]);
  const filterCount = activeChips(filters).length;
  // Spends, money in and to review have quick chips of their own; the other filters show as removable chips.
  const chips = activeChips(filters).filter((chip) => !('reviewOnly' in chip.clear) && !('kind' in chip.clear && (filters.kind === 'expense' || filters.kind === 'income')));
  const quick: Quick = filters.reviewOnly ? 'review' : filters.kind === 'expense' || filters.kind === 'income' ? filters.kind : 'all';
  const pickQuick = (q: Quick) =>
    setFilters({
      ...filters,
      kind: q === 'expense' || q === 'income' ? q : q === 'all' ? 'all' : filters.kind,
      reviewOnly: q === 'review' ? !filters.reviewOnly : false,
    });
  const perDay = custom ? null : Math.round(totals.moneyOut / daysSoFar(month, thisMonth));

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(row) => row.tx.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
        ListHeaderComponent={
          <View>
            <View style={styles.monthRow}>
              {custom ? (
                <Text style={[styles.month, styles.grow]} accessibilityRole="header">
                  {asked ? 'Your question' : dateLabel(filters)}
                </Text>
              ) : (
                <>
                  <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth(addMonths(month, -1))} style={styles.arrow}>
                    <Feather name="chevron-left" size={22} color={colors.text} />
                  </Pressable>
                  <Text style={[styles.month, styles.grow]} accessibilityRole="header">
                    {formatMonth(month)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Next month"
                    accessibilityState={{ disabled: month >= thisMonth }}
                    disabled={month >= thisMonth}
                    hitSlop={8}
                    onPress={() => setMonth(addMonths(month, 1))}
                    style={[styles.arrow, month >= thisMonth && styles.off]}
                  >
                    <Feather name="chevron-right" size={22} color={colors.text} />
                  </Pressable>
                </>
              )}
              {!asked && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={searching ? 'Close search' : 'Search'}
                    accessibilityState={{ expanded: searching }}
                    onPress={() => {
                      if (searching) setQuery('');
                      setSearching(!searching);
                    }}
                    style={[styles.filterButton, searching && styles.filterOn]}
                  >
                    <Feather name={searching ? 'x' : 'search'} size={18} color={searching ? colors.onInk : colors.text} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={filterCount > 0 ? `Filters, ${filterCount} on` : 'Filters'}
                    onPress={() => setFiltering(true)}
                    style={[styles.filterButton, filterCount > 0 && styles.filterOn]}
                  >
                    <Feather name="sliders" size={18} color={filterCount > 0 ? colors.onInk : colors.text} />
                  </Pressable>
                </>
              )}
            </View>
            {asked && answer ? (
              <AnswerCard
                asked={asked}
                answer={answer}
                today={today}
                focus={focus}
                groupName={groupName}
                onFocus={setFocus}
                onChange={(next) => {
                  setAsked({ ...asked, query: next });
                  setFocus(null);
                }}
                onClose={() => {
                  setAsked(null);
                  setFocus(null);
                }}
              />
            ) : (
              !searching && <AskBox busy={askBusy} aiOn={aiOn} onAsk={(q) => void ask(q)} />
            )}
            {searching && (
              <View style={styles.search}>
                <Feather name="search" size={18} color={colors.muted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search payee, category or amount"
                  placeholderTextColor={colors.placeholder}
                  accessibilityLabel="Search"
                  style={styles.searchInput}
                  autoFocus
                  autoCorrect={false}
                  returnKeyType="search"
                />
              </View>
            )}
            <OfflineNote />
            {syncError && <Text style={styles.note}>{syncError}</Text>}
            {waiting > 0 && (
              <View style={styles.waiting} accessibilityRole="text">
                <Feather name="cpu" size={14} color={colors.muted} />
                <Text style={styles.waitingText}>
                  {waiting} {waiting === 1 ? 'shop' : 'shops'} waiting for AI to suggest a category
                </Text>
              </View>
            )}
            {!asked && (
              <>
                <View style={styles.summary}>
                  <Total label="Spent" value={formatSummary(totals.moneyOut)} note={perDay !== null && totals.moneyOut > 0 ? `${formatSummary(perDay)} a day` : null} />
                  <Total label="Money in" value={formatSummary(totals.moneyIn)} color={totals.moneyIn > 0 ? colors.primary : undefined} note={sources} />
                </View>
                {totals.unpriced > 0 && (
                  <Text style={styles.note}>
                    {totals.unpriced} {totals.unpriced === 1 ? 'entry' : 'entries'} in another currency left out until the exchange rate loads.
                  </Text>
                )}
                <View style={styles.quick}>
                  <Chips>
                    {QUICK.map((chip) => (
                      <Chip key={chip.key} label={chip.label} selected={quick === chip.key} onPress={() => pickQuick(chip.key)} />
                    ))}
                    {(toReview > 0 || quick === 'review') && <Chip label={`To review · ${toReview}`} selected={quick === 'review'} onPress={() => pickQuick('review')} warning />}
                  </Chips>
                </View>
                {chips.length > 0 && (
                  <View style={styles.chips}>
                    {chips.map((chip) => (
                      <Pressable
                        key={chip.label}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove filter ${chip.label}`}
                        onPress={() => setFilters({ ...filters, ...chip.clear })}
                        style={styles.chip}
                      >
                        <Text style={styles.chipText}>{chip.label}</Text>
                        <Feather name="x" size={14} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.dayRow}>
            <Text style={styles.day}>{section.title}</Text>
            <Text style={styles.dayTotal}>
              {section.moneyOut > 0 ? `−${formatSummary(section.moneyOut)}` : ''}
              {section.moneyIn > 0 && section.moneyOut > 0 ? ' · ' : ''}
              {section.moneyIn > 0 && <Text style={{ color: colors.primary }}>+{formatSummary(section.moneyIn)}</Text>}
            </Text>
          </View>
        )}
        renderItem={({ item, index, section }) => {
          const first = index === 0;
          const last = index === section.data.length - 1;
          return (
            <View style={[styles.cardRow, first && styles.cardFirst, last && styles.cardLast]}>
              <View style={!last && styles.cardDivider}>
                <TransactionItem row={item} showTime />
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          <Text style={styles.empty}>{asked ? 'No entries match this question.' : query.trim() ? 'Nothing matches your search.' : filterCount > 0 ? 'Nothing matches these filters.' : 'No entries this month.'}</Text>
        }
      />
      <FilterSheet
        visible={filtering}
        value={filters}
        accounts={accounts}
        categories={data.tree}
        count={count}
        onApply={(f) => {
          setFilters(f);
          setFiltering(false);
        }}
        onClose={() => setFiltering(false)}
      />
    </>
  );
}

/** One of the month's two totals, with a short note under it. */
function Total({ label, value, color, note }: { label: string; value: string; color?: string; note?: string | null }) {
  const styles = useStyles();
  return (
    <Card style={styles.total}>
      <Text style={styles.totalLabel}>{label}</Text>
      <Text style={[styles.totalValue, color ? { color } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {note ? (
        <Text style={styles.totalLabel} numberOfLines={1}>
          {note}
        </Text>
      ) : null}
    </Card>
  );
}

/** "3 Nov to 18 Nov 2026" for a filter's dates; an unset end reads as its month's start or end. */
function dateLabel(f: Pick<ActivityFilters, 'from' | 'to'>): string {
  const day = (key: DateKey) => formatDay(startOfDate(key).toISOString());
  if (f.from !== null && f.to !== null) return f.from === f.to ? day(f.from) : `${day(f.from)} to ${day(f.to)}`;
  if (f.from !== null) return `From ${day(f.from)}`;
  return `Up to ${day(f.to!)}`;
}

const useStyles = makeStyles((colors) => ({
  list: { paddingHorizontal: 16, paddingBottom: 48, backgroundColor: colors.background, flexGrow: 1 },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginVertical: 8 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.3 },
  grow: { flex: 1, textAlign: 'center' },
  month: { fontSize: 17, fontWeight: '600', color: colors.text },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  filterOn: { borderColor: colors.ink, backgroundColor: colors.ink },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 14,
    marginBottom: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 10 },
  quick: { marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.primarySurface },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  note: { fontSize: 13, color: colors.muted, marginBottom: 8 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  waitingText: { fontSize: 13, color: colors.muted },
  summary: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  total: { flex: 1, gap: 4, padding: 14 },
  totalLabel: { fontSize: 12, color: colors.muted },
  totalValue: { fontSize: 20, fontWeight: '700', color: colors.text, ...figures },
  dayRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, paddingTop: 18, paddingBottom: 6, backgroundColor: colors.background },
  day: { fontSize: 13, fontWeight: '600', color: colors.muted },
  cardRow: { paddingHorizontal: 14, backgroundColor: colors.surface, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border },
  cardFirst: { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingTop: 2 },
  cardLast: { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, paddingBottom: 2 },
  cardDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  dayTotal: { fontSize: 13, fontWeight: '600', color: colors.muted, ...figures },
  empty: { fontSize: 14, color: colors.muted, marginTop: 24, textAlign: 'center' },
}));
