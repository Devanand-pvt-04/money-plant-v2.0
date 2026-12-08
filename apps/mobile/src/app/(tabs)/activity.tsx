import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { addDays, addMonths, monthBounds, monthOf, startOfDate, type DateKey, type MonthKey } from '@money-plant/core';
import { FilterSheet, NO_FILTERS, activeChips, passes, type ActivityFilters, type FilterContext } from '@/components/activity-filters';
import { formatDay, formatMonth } from '@/components/format';
import { OfflineNote } from '@/components/offline-note';
import { TransactionItem } from '@/components/transaction-item';
import { makeStyles, radius, useColors } from '@/components/ui';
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

/** The range's entries, each category's parent, and each entry's size in the home currency (decision 0017). */
async function load(range: Range) {
  const [rows, tree] = await Promise.all([listTransactions(range), listCategories()]);
  const converter = await homeConverter(rows.flatMap((r) => r.legs.slice(0, 1).map((leg) => ({ currency: leg.currency, occurredAt: r.tx.occurredAt }))));
  const sizes = new Map<string, number | null>();
  for (const row of rows) {
    const leg = row.legs[0];
    const home = leg ? converter.toHome(leg.amount, leg.currency, row.tx.occurredAt) : 0;
    sizes.set(row.tx.id, home === null ? null : Math.abs(home));
  }
  const context: FilterContext = { parents: new Map(flatten(tree).map((c) => [c.id, c.parentId])), sizes };
  return { rows, range, tree, context };
}

/** Groups entries, already newest first, by their day. */
function byDay(rows: readonly TransactionRow[]): { title: string; data: TransactionRow[] }[] {
  const sections: { title: string; data: TransactionRow[] }[] = [];
  for (const row of rows) {
    const title = formatDay(row.tx.occurredAt);
    const last = sections[sections.length - 1];
    if (last?.title === title) last.data.push(row);
    else sections.push({ title, data: [row] });
  }
  return sections;
}

/**
 * HOME-2: one month of entries, newest first and grouped by day, with the
 * month picked by arrows, and a filter sheet for dates, type, account,
 * category, amount, source and entries to review. Only the month, or the
 * filter's dates, is read from the database. Search and the month's totals
 * come over from v1 next.
 */
export default function Activity() {
  const colors = useColors();
  const styles = useStyles();
  const [month, setMonth] = useState<MonthKey>(() => monthOf(new Date()));
  const [filters, setFilters] = useState<ActivityFilters>(NO_FILTERS);
  const [filtering, setFiltering] = useState(false);
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  const range = rangeOf(month, filters);
  const { data, reload } = useLedger(
    () => load(range),
    { rows: [] as TransactionRow[], range: null as Range | null, tree: [] as CategoryNode[], context: { parents: new Map(), sizes: new Map() } as FilterContext },
    'activity',
  );
  const { refresh, refreshing, syncError } = useSync();
  const thisMonth = monthOf(new Date());
  const custom = filters.from !== null || filters.to !== null;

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

  const sections = useMemo(() => byDay(data.rows.filter((row) => passes(row, filters, data.context))), [data, filters]);
  const chips = activeChips(filters);

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(row) => row.tx.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.primary]} />}
        ListHeaderComponent={
          <View>
            <View style={styles.monthRow}>
              {custom ? (
                <Text style={[styles.month, styles.grow]} accessibilityRole="header">
                  {dateLabel(filters)}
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={chips.length > 0 ? `Filters, ${chips.length} on` : 'Filters'}
                onPress={() => setFiltering(true)}
                style={[styles.filterButton, chips.length > 0 && styles.filterOn]}
              >
                <Feather name="sliders" size={18} color={chips.length > 0 ? colors.onInk : colors.text} />
              </Pressable>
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
            <OfflineNote />
            {syncError && <Text style={styles.note}>{syncError}</Text>}
          </View>
        }
        renderSectionHeader={({ section }) => <Text style={styles.day}>{section.title}</Text>}
        renderItem={({ item }) => <TransactionItem row={item} showTime />}
        ListEmptyComponent={<Text style={styles.empty}>{chips.length > 0 ? 'Nothing matches these filters.' : 'No entries this month.'}</Text>}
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.primarySurface },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  note: { fontSize: 13, color: colors.muted, marginBottom: 8 },
  day: { fontSize: 13, fontWeight: '600', color: colors.muted, marginTop: 16, marginBottom: 4 },
  empty: { fontSize: 14, color: colors.muted, marginTop: 24, textAlign: 'center' },
}));
