import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, SectionList, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { isBalanceScheme, startOfDate, type AccountType, type CurrencyCode } from '@money-plant/core';
import type { LocalDeposit, LocalHolding } from '@money-plant/db-schema';
import { accountLabel } from '@/components/account-picker';
import { formatAmount, formatDate, formatDay, formatSummary, formatTime } from '@/components/format';
import { FundView } from '@/components/fund-view';
import { DepositCard, HoldingsCard, ordinal } from '@/components/investment-cards';
import { TransactionItem } from '@/components/transaction-item';
import { Button, ErrorText, MoneyCard, figures, makeStyles, radius, useColors } from '@/components/ui';
import { deleteAccount } from '@/lib/accounts';
import { cardCycle, type CardCycle } from '@/lib/cards';
import { marketValues, type MarketAccountValue } from '@/lib/demat';
import { getDeposit } from '@/lib/deposits';
import { onLedgerChange } from '@/lib/events';
import { fundPage, type FundPage } from '@/lib/fund-chart';
import { fundValues, listHoldings, type FundValue } from '@/lib/funds';
import { homeCurrency } from '@/lib/home-currency';
import { accountHistory, adoptBankBalance, listAccountBalances, listAccountTransactions, type AccountBalance, type TransactionRow } from '@/lib/ledger';
import { recurringOverview, type UpcomingPayment } from '@/lib/recurring';
import { statementTargets } from '@/lib/statements';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The first moment of a month in the phone's time zone, `offset` months from `base`. */
function monthStart(base: Date, offset = 0): Date {
  return new Date(base.getFullYear(), base.getMonth() + offset, 1);
}

interface Loaded {
  balance: AccountBalance | null;
  rows: TransactionRow[];
  /** The balance at the end of the month shown. */
  monthEnd: number;
  firstEntryAt: string | null;
  cycle: CardCycle | null;
  /** An FD, RD or savings scheme's terms (NW-2, NW-6). */
  deposit: LocalDeposit | null;
  /** A mutual fund from a CAS, with its value and page (NW-3). */
  fund: { holding: LocalHolding; value: FundValue; page: FundPage } | null;
  /** A demat or NPS account's holdings at their latest prices (NW-5, NW-6). */
  market: MarketAccountValue | null;
  /** REC-3: recurring payments due from this account. */
  upcoming: UpcomingPayment[];
}

const DEPOSIT_TYPES: readonly AccountType[] = ['fd', 'rd', 'savings_scheme'];
const INVESTMENT_TYPES: readonly AccountType[] = [...DEPOSIT_TYPES, 'mutual_fund', 'stock', 'nps'];

/** The investment parts of an account's page, read only for the types that have them. */
async function loadInvestment(balance: AccountBalance | null): Promise<Pick<Loaded, 'deposit' | 'fund' | 'market'>> {
  const none = { deposit: null, fund: null, market: null };
  if (!balance) return none;
  const { id, type } = balance.account;
  const own = new Map([[id, balance.balance]]);
  if (DEPOSIT_TYPES.includes(type)) return { ...none, deposit: await getDeposit(id) };
  if (type === 'stock' || type === 'nps') return { ...none, market: (await marketValues(own)).get(id) ?? null };
  if (type !== 'mutual_fund') return none;
  const holding = (await listHoldings()).find((h) => h.accountId === id);
  if (!holding) return none;
  const [values, page] = await Promise.all([fundValues(own), fundPage(id, balance.balance)]);
  const value = values.get(id);
  return { ...none, fund: value && page ? { holding, value, page } : null };
}

/** Only the month shown is read from the database. */
async function load(id: string, month: Date): Promise<Loaded> {
  const from = month.toISOString();
  const to = monthStart(month, 1).toISOString();
  const [balances, rows, history, recurring] = await Promise.all([
    listAccountBalances(),
    listAccountTransactions(id, { from, to }),
    accountHistory(id, to),
    recurringOverview().catch(() => ({ upcoming: [] as UpcomingPayment[] })),
  ]);
  const balance = balances.find((b) => b.account.id === id) ?? null;
  const [cycle, investment] = await Promise.all([balance?.account.type === 'credit_card' ? cardCycle(id) : null, loadInvestment(balance)]);
  return { balance, rows, monthEnd: history.balanceBefore, firstEntryAt: history.firstEntryAt, cycle, ...investment, upcoming: recurring.upcoming.filter((u) => u.item.accountId === id) };
}

const legOf = (row: TransactionRow, id: string) => row.legs.find((l) => l.accountId === id)?.amount ?? 0;

/**
 * NW-4, LED-7, LED-12 (decision 0015): one account. Its balance and whether
 * it matches the bank, a card's bill and cycle, the month's money in and out,
 * and its entries by day with the balance after each day, a month at a time.
 * NW-2, NW-5, NW-6: deposits show their terms and interest, demat and NPS
 * accounts their holdings. NW-3: a fund from a CAS has a page of its own.
 */
export default function AccountPage() {
  const colors = useColors();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [month, setMonth] = useState(() => monthStart(new Date()));
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isCurrent = month.getTime() === monthStart(new Date()).getTime();

  const reload = useCallback(() => {
    load(id, month).then(setData, () => setError("Couldn't read this account on this phone. Try again."));
  }, [id, month]);

  useEffect(() => {
    reload();
    return onLedgerChange(reload);
  }, [reload]);

  if (!data) return <View style={styles.screen}>{error && <ErrorText>{error}</ErrorText>}</View>;
  if (!data.balance) {
    return (
      <View style={[styles.screen, styles.list]}>
        <Text style={styles.meta}>This account was removed.</Text>
      </View>
    );
  }
  const { account, balance, value, reconciliation, typeLabel, liability, homeValue } = data.balance;
  const currency = account.currency;
  const investment = INVESTMENT_TYPES.includes(account.type);
  const passbook = !!data.deposit && isBalanceScheme(data.deposit.kind);
  const isCard = account.type === 'credit_card';
  const canImport = statementTargets([data.balance]).length > 0;
  const owed = liability && balance <= 0;
  const firstMonth = data.firstEntryAt ? monthStart(new Date(data.firstEntryAt)) : monthStart(new Date());
  const isFirst = month.getTime() <= firstMonth.getTime();

  let moneyIn = 0;
  let moneyOut = 0;
  for (const row of data.rows) {
    const amount = legOf(row, account.id);
    if (amount > 0) moneyIn += amount;
    else moneyOut -= amount;
  }
  // Entries by day, newest first, each day with the balance at its end.
  const sections: { title: string; after: number; data: TransactionRow[] }[] = [];
  let running = data.monthEnd;
  for (const row of data.rows) {
    const title = formatDay(row.tx.occurredAt);
    let section = sections[sections.length - 1];
    if (!section || section.title !== title) {
      section = { title, after: running, data: [] };
      sections.push(section);
    }
    section.data.push(row);
    running -= legOf(row, account.id);
  }

  const footer = (
    <View style={styles.footer}>
      <Button title="Delete account" variant="secondary" onPress={confirmDelete} />
    </View>
  );

  function confirmDelete() {
    Alert.alert('Delete account?', `${account.name} will be removed from all your devices. Its entries stay in Activity.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteAccount(account.id).then(() => router.back(), () => setError("Couldn't delete it on this phone. Try again."));
        },
      },
    ]);
  }

  if (data.fund) return <FundView balance={data.balance} fund={data.fund} page={data.fund.page} footer={footer} />;

  return (
    <SectionList
      style={styles.screen}
      sections={sections}
      keyExtractor={(row) => row.tx.id}
      contentContainerStyle={styles.list}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={styles.header}>
          <Stack.Screen options={{ title: accountLabel(account) }} />
          <MoneyCard>
            <View style={styles.heroTop}>
              <Text style={styles.heroMuted}>
                {[typeLabel, account.institution, account.last4 ? `••${account.last4}` : null].filter(Boolean).join(' · ')}
              </Text>
              <Text style={styles.heroLabel}>{owed ? 'You owe' : liability ? 'In credit' : investment ? 'Worth today' : 'Balance'}</Text>
              <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
                {formatAmount(owed ? -balance : investment ? value : balance, currency)}
              </Text>
              {currency !== homeCurrency() && homeValue !== null && <Text style={styles.heroMuted}>About {formatSummary(Math.abs(homeValue))} today</Text>}
              {reconciliation && <Reconciled reconciliation={reconciliation} currency={currency} card={isCard} />}
            </View>
            <View style={styles.heroStats}>
              <View style={styles.grow}>
                <Text style={styles.heroMuted}>{isCurrent ? 'In this month' : `In, ${MONTH_NAMES[month.getMonth()]}`}</Text>
                <Text style={[styles.heroStat, { color: colors.heroAccent }]}>+{formatAmount(moneyIn, currency)}</Text>
              </View>
              <View style={styles.grow}>
                <Text style={styles.heroMuted}>{isCurrent ? 'Out this month' : `Out, ${MONTH_NAMES[month.getMonth()]}`}</Text>
                <Text style={styles.heroStat}>−{formatAmount(moneyOut, currency)}</Text>
              </View>
            </View>
          </MoneyCard>

          {DEPOSIT_TYPES.includes(account.type) && <DepositCard accountId={account.id} deposit={data.deposit} balance={balance} value={value} />}
          {data.market && <HoldingsCard market={data.market} />}
          <View style={styles.actions}>
            {/* A deposit's balance follows its terms, and holdings' from their statement; a passbook scheme's is typed in. */}
            {((!data.deposit && !data.market) || passbook) && (
              <PillButton title={passbook ? 'Update from passbook' : 'Set balance'} onPress={() => router.push(`/account/balance?id=${account.id}`)} />
            )}
            <PillButton title="Edit details" onPress={() => router.push(`/account/details?id=${account.id}`)} />
          </View>
          {(isCard || canImport || reconciliation?.flagged) && (
            <View style={styles.actions}>
              {isCard && (
                <PillButton
                  title={account.creditLimitPaise !== null ? `Limit ${formatAmount(account.creditLimitPaise, currency)}` : 'Set credit limit'}
                  onPress={() => router.push(`/account/limit?id=${account.id}`)}
                />
              )}
              {canImport && <PillButton title="Import statement" onPress={() => router.push(`/statement-import?account=${account.id}`)} />}
              {reconciliation?.flagged && (
                <PillButton
                  title={isCard ? "Use the card's balance" : "Use the bank's balance"}
                  onPress={() => {
                    adoptBankBalance(account.id, reconciliation.latest.anchor).catch(() => setError("Couldn't save that on this phone. Try again."));
                  }}
                />
              )}
            </View>
          )}
          {isCard && data.cycle && <CardBillCard accountId={account.id} cycle={data.cycle} currency={currency} />}
          {isCard && account.creditLimitPaise === null && (
            <Text style={styles.meta}>Add the card's credit limit so its SMS can tell the app what the card really owes.</Text>
          )}
          {data.upcoming.length > 0 && (
            <View style={styles.paidFrom}>
              <Text style={styles.section}>PAID FROM HERE</Text>
              <View style={styles.chips}>
                {data.upcoming.map((u) => (
                  <Pressable key={u.item.id} accessibilityRole="button" onPress={() => router.push(`/recurring/${u.item.id}`)} style={styles.chip}>
                    <Text style={styles.chipText}>
                      {u.item.name} {formatAmount(u.item.amount, u.item.currency ?? currency)} · {ordinal(Number(u.item.nextDue.slice(8, 10)))}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
          {error && <ErrorText>{error}</ErrorText>}

          <View style={styles.monthRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              accessibilityState={{ disabled: isFirst }}
              disabled={isFirst}
              hitSlop={8}
              onPress={() => setMonth((m) => monthStart(m, -1))}
              style={[styles.arrow, isFirst && styles.off]}
            >
              <Feather name="chevron-left" size={22} color={colors.text} />
            </Pressable>
            <Text style={styles.month} accessibilityRole="header">
              {MONTH_NAMES[month.getMonth()]} {month.getFullYear()}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              accessibilityState={{ disabled: isCurrent }}
              disabled={isCurrent}
              hitSlop={8}
              onPress={() => setMonth((m) => monthStart(m, 1))}
              style={[styles.arrow, isCurrent && styles.off]}
            >
              <Feather name="chevron-right" size={22} color={colors.text} />
            </Pressable>
          </View>
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View style={styles.day}>
          <Text style={styles.dayText}>{section.title.toUpperCase()}</Text>
          <Text style={styles.dayAfter}>Balance after: {formatAmount(section.after, currency)}</Text>
        </View>
      )}
      renderItem={({ item, index, section }) => (
        <View style={[styles.cardRow, index === 0 && styles.cardFirst, index === section.data.length - 1 && styles.cardLast]}>
          <View style={index < section.data.length - 1 ? styles.cardDivider : undefined}>
            <TransactionItem row={item} showTime />
          </View>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.meta}>No entries this month.</Text>}
      ListFooterComponent={footer}
    />
  );
}

/** A calendar date like "2026-10-18" on the phone's own clock. */
const onDay = (key: string) => formatDate(startOfDate(key).toISOString());

/** Decision 0024: the card's latest bill, whether payments cleared it, and this cycle's spending. */
function CardBillCard({ accountId, cycle, currency }: { accountId: string; cycle: CardCycle; currency: CurrencyCode }) {
  const styles = useStyles();
  const { bill, cycleSpend, cycleStart, nextStatement } = cycle;
  const due = bill?.dueOn ? onDay(bill.dueOn) : null;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(`/account/cycle?id=${accountId}`)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      {bill ? (
        <>
          <View style={styles.line}>
            <Text style={styles.lineLabel}>Bill of {onDay(bill.statementOn)}</Text>
            <Text style={styles.lineAmount}>{formatAmount(bill.total, currency)}</Text>
          </View>
          <Text style={styles.cardText}>
            {bill.status.cleared
              ? `Paid${bill.status.paid > bill.total ? ` (${formatAmount(bill.status.paid, currency)})` : ''}. The bill is cleared.`
              : bill.status.paid > 0
                ? `${formatAmount(bill.status.paid, currency)} paid, ${formatAmount(bill.status.remaining, currency)} still due${due ? ` by ${due}` : ''}.`
                : `${formatAmount(bill.status.remaining, currency)} due${due ? ` by ${due}` : ''}${bill.minimum !== null ? ` (minimum ${formatAmount(bill.minimum, currency)})` : ''}.`}
          </Text>
        </>
      ) : (
        <Text style={styles.cardText}>The card's statement SMS will show the bill here.</Text>
      )}
      {cycleSpend !== null && cycleStart && (
        <View style={styles.line}>
          <Text style={styles.lineLabel}>Spent since {onDay(cycleStart)}</Text>
          <Text style={styles.lineAmount}>{formatAmount(cycleSpend, currency)}</Text>
        </View>
      )}
      <Text style={styles.note}>{nextStatement ? `Next statement ${onDay(nextStatement)}. Tap to change the billing cycle.` : 'Tap to add the billing cycle.'}</Text>
    </Pressable>
  );
}

function PillButton({ title, onPress }: { title: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
      <Text style={styles.pillText}>{title}</Text>
    </Pressable>
  );
}

/** "8:43 pm" for today, "3 Nov 2026" before. */
function when(iso: string): string {
  return new Date(iso).toDateString() === new Date().toDateString() ? formatTime(iso) : formatDate(iso);
}

/** LED-7: whether the ledger matches the latest balance the bank or card reported, by SMS or statement. */
function Reconciled({ reconciliation, currency, card }: { reconciliation: NonNullable<AccountBalance['reconciliation']>; currency: CurrencyCode; card: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { flagged, latest } = reconciliation;
  const said = `the ${card ? 'card' : 'bank'}'s ${latest.anchor.from === 'statement' ? 'statement' : 'SMS'} of ${when(latest.anchor.observedAt)}`;
  return (
    <View style={styles.reconciled}>
      <Feather name={flagged ? 'alert-circle' : 'check'} size={14} color={flagged ? colors.heroWarning : colors.heroAccent} />
      <Text style={[styles.reconciledText, flagged && { color: colors.heroWarning }]}>
        {flagged ? `Off by ${formatAmount(Math.abs(latest.gap), currency)} from ${said}` : `Matches ${said}`}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 48 },
  header: { gap: 12, marginBottom: 4 },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  heroTop: { gap: 4 },
  heroMuted: { fontSize: 13, color: colors.heroMuted, lineHeight: 18 },
  heroLabel: { fontSize: 13, color: colors.heroMuted, marginTop: 6 },
  heroAmount: { fontSize: 34, fontWeight: '700', color: colors.heroText, letterSpacing: -1, ...figures },
  heroStats: { flexDirection: 'row', gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.heroLine },
  heroStat: { fontSize: 15, fontWeight: '600', color: colors.heroText, marginTop: 2, ...figures },
  grow: { flex: 1, minWidth: 0 },
  reconciled: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  reconciledText: { flex: 1, fontSize: 12, color: colors.heroAccent },
  actions: { flexDirection: 'row', gap: 8 },
  pill: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  pillText: { fontSize: 13, fontWeight: '600', color: colors.text, textAlign: 'center', ...figures },
  pressed: { opacity: 0.75 },
  card: { padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 },
  cardText: { fontSize: 14, color: colors.text, lineHeight: 20 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  lineLabel: { fontSize: 14, color: colors.muted, flex: 1 },
  lineAmount: { fontSize: 14, fontWeight: '600', color: colors.text, ...figures },
  note: { fontSize: 12, color: colors.muted },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.3 },
  month: { fontSize: 17, fontWeight: '600', color: colors.text },
  day: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingTop: 16, paddingBottom: 6 },
  dayText: { fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 0.3 },
  dayAfter: { fontSize: 13, color: colors.muted, ...figures },
  cardRow: { paddingHorizontal: 14, backgroundColor: colors.surface, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border },
  cardFirst: { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingTop: 2 },
  cardLast: { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, paddingBottom: 2 },
  cardDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  footer: { marginTop: 24 },
  section: { fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 0.3, marginTop: 4 },
  paidFrom: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.subtle },
  chipText: { fontSize: 12, color: colors.text, ...figures },
}));
