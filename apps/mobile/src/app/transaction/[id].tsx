import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { formatMoney, type CurrencyCode } from '@money-plant/core';
import { describePattern, type Rule } from '@money-plant/categoriser';
import { REVIEW_REASON_LABELS, USER_SET_FIELDS, foreignAmount, isEstimated, type LedgerSource, type UserSetField } from '@money-plant/matcher';
import { AccountPicker } from '@/components/account-picker';
import { EditFieldSheet, ownLeg, type EditField } from '@/components/edit-field-sheet';
import { ExplainCard } from '@/components/explain-card';
import { CategoryIcon } from '@/components/category-icon';
import { pickDateTime } from '@/components/date-fields';
import { Sheet } from '@/components/sheet';
import { Button, Card, Initial, MoneyCard, figures, radius, useColors, makeStyles } from '@/components/ui';
import { formatAmount, formatDay, formatTime } from '@/components/format';
import { displayAmount, transactionTitle } from '@/components/transaction-item';
import { useCategoryChange } from '@/components/use-category-change';
import { whyLabel } from '@/components/why';
import { LinkContactSheet } from '@/components/link-contact';
import { confirmEntry, editEntry, notATransfer } from '@/lib/entries';
import { toError } from '@/lib/errors';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { homeCurrency } from '@/lib/home-currency';
import { getDispute, type Dispute } from '@/lib/disputes';
import { deleteTransaction, getTransaction, listAccountBalances, type AccountBalance, type TransactionRow } from '@/lib/ledger';
import { itemsOnEntry, setEntryCategory, type ItemView } from '@/lib/shared';
import { CategoryPicker } from '@/components/category-picker';
import { getRule } from '@/lib/rules-store';
import { useLedger } from '@/lib/use-ledger';
import { linkEntry, listRecurring, recurringAmount, recurringPaidBy } from '@/lib/recurring';
import type { RecurringPayment } from '@money-plant/matcher';

const KIND_LABELS = { expense: 'Money out', income: 'Money in', transfer: 'Transfer', adjustment: 'Adjustment', iou: 'Loan or repayment' } as const;

const FIELD_LABELS: Record<UserSetField, string> = {
  category: 'category',
  counterparty: 'payee',
  amount: 'amount',
  account: 'account',
  occurredAt: 'date',
  note: 'note',
  kind: 'type',
};

const SOURCE_BADGES: Record<string, string> = {
  sms: 'Bank SMS',
  shortcut: 'Bank SMS',
  notification: 'UPI app',
  app_payment: 'Paid in app',
  statement: 'Statement',
  manual: 'Added by you',
};

/**
 * LED-2, LED-8, CAT-6 (decision 0015): an entry on a money card, then one line
 * per field (each opens a sheet for just that field), the things to do with
 * it, and a short history of where it came from and who changed what.
 */
export default function TransactionDetail() {
  const colors = useColors();
  const styles = useStyles();
  const { id, explain, pick } = useLocalSearchParams<{ id: string; explain?: string; pick?: string }>();
  const { data: row } = useLedger(() => getTransaction(id), null as TransactionRow | null, 'entry');
  // HOME-7: a payment the user said they didn't make.
  const { data: dispute } = useLedger(() => getDispute(id), null as Dispute | null, 'entry-dispute');
  const [rule, setRule] = useState<Rule | null>(null);
  const [editing, setEditing] = useState<EditField | null>(null);
  const [pickingAccount, setPickingAccount] = useState(false);
  const [accountChoices, setAccountChoices] = useState<AccountBalance[]>([]);
  const [more, setMore] = useState(false);
  const [linking, setLinking] = useState(false);
  const { picker, change } = useCategoryChange();
  // A refund keeps the entry it gives money back for in categoryRuleId (LED-5).
  const refundOf = row?.tx.categoryReason === 'refund' ? row.tx.categoryRuleId : null;
  // Decision 0057: a recurring payment's debit keeps the payment's id there instead of a rule's.
  const ruleId = refundOf || row?.tx.categoryReason === 'recurring' ? null : (row?.tx.categoryRuleId ?? null);
  // Decision 0057: the recurring payment this entry paid, and the ones it could be linked to.
  const [paidFor, setPaidFor] = useState<RecurringPayment | null>(null);
  const [recurringChoices, setRecurringChoices] = useState<RecurringPayment[] | null>(null);

  useEffect(() => {
    if (ruleId) getRule(ruleId).then(setRule);
    else setRule(null);
  }, [ruleId]);

  // Decision 0026: the shared items this entry is the user's side of.
  const [items, setItems] = useState<ItemView[]>([]);
  // An entry carrying shared items has people's legs besides its category; its category changes as a whole.
  const [splitCategories, setSplitCategories] = useState<CategoryNode[] | null>(null);
  const rev = row?.tx.postings.map((p) => `${p.accountId}:${p.amount}`).join('|');
  useEffect(() => {
    let live = true;
    recurringPaidBy(id).then(
      (found) => live && setPaidFor(found),
      () => live && setPaidFor(null),
    );
    return () => {
      live = false;
    };
  }, [id, row]);

  useEffect(() => {
    let live = true;
    itemsOnEntry(id).then(
      (found) => live && setItems(found),
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [id, rev]);
  // CAP-13: Change or Choose on the entry's notification opens the category picker straight away.
  const pickOpened = useRef(false);
  useEffect(() => {
    if (pick !== '1' || pickOpened.current || !row || row.tx.kind === 'transfer') return;
    pickOpened.current = true;
    change(row.tx.id, row.tx.kind === 'income' && row.tx.categoryReason !== 'refund' ? 'income' : 'expense', row.tx.counterparty);
  }, [pick, row, change]);

  if (!row) return null;
  const { tx } = row;
  // A refund is money in that sits on a spending category.
  const flow = tx.kind === 'income' && !refundOf ? 'income' : 'expense';
  const userSet = USER_SET_FIELDS.filter((f) => tx.userSetFields.includes(f)).map((f) => FIELD_LABELS[f]);
  const ruleText =
    rule?.match.kind === 'pattern'
      ? describePattern(rule.match, row.legs[0]?.accountName ?? null, (row.legs[0]?.currency as CurrencyCode | undefined) ?? homeCurrency())
      : rule?.match.kind === 'rule'
        ? (rule.match.merchant ?? rule.match.vpa ?? rule.match.keyword ?? '')
        : null;

  const amount = displayAmount(row, colors);
  const isTransfer = tx.kind === 'transfer';
  const why = whyLabel(tx, row.aiConfidence);
  const accounts = [...row.legs].sort((a, b) => a.amount - b.amount).map((leg) => leg.accountName).join(' → ') || 'Paid by someone else';
  // Decision 0026: an entry carrying shared items has legs for people besides its category.
  const split = items.length > 0 || (tx.postings.length > 2 && tx.kind === 'expense');
  const twoLegs = tx.postings.length === 2;
  const own = ownLeg(row);
  const foreign = foreignAmount(tx);
  const firstSource = [...tx.sources].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))[0];
  const badge = firstSource ? (SOURCE_BADGES[firstSource.kind] ?? 'Added') : null;
  // Decision 0026: money out can be split, lent or a repayment; money in a loan or a repayment.
  const plainPayment = (tx.kind === 'expense' || tx.kind === 'income') && row.legs.length === 1;
  const out = plainPayment && row.legs[0]!.amount < 0;
  const canSplit = out && tx.kind === 'expense';
  const canLend = plainPayment && !split && twoLegs;
  const canRecur = tx.kind === 'expense' && row.legs.length === 1;
  async function openSplitCategories() {
    setSplitCategories((await listCategories()).filter((c) => c.flow === flow));
  }
  async function openAccounts() {
    setAccountChoices(await listAccountBalances());
    setPickingAccount(true);
  }
  async function openRecurring() {
    const items = (await listRecurring()).filter((item) => item.status === 'active' || item.status === 'paused');
    if (items.length === 0) return router.push(`/recurring/new?from=${tx.id}`);
    // Closest amount first.
    const spent = Math.abs(row?.legs[0]?.amount ?? 0);
    setRecurringChoices(items.sort((a, b) => Math.abs(a.amount - spent) - Math.abs(b.amount - spent)));
  }
  function linkTo(item: RecurringPayment) {
    setRecurringChoices(null);
    linkEntry(item.id, tx.id).catch((e: unknown) => Alert.alert("Couldn't link it", String(e instanceof Error ? e.message : e)));
  }
  const editCategory = () => (split ? void openSplitCategories() : change(tx.id, flow, tx.counterparty));

  function remove() {
    setMore(false);
    Alert.alert('Remove this entry?', 'It disappears from balances on all your devices. The message will not be imported again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => deleteTransaction(tx.id).then(() => router.back()) },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen
        options={{
          title: '',
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="More" hitSlop={8} onPress={() => setMore(true)} style={styles.moreButton}>
              <Feather name="more-vertical" size={20} color={colors.text} />
            </Pressable>
          ),
        }}
      />
      {picker}

      <Pressable accessibilityRole="button" accessibilityLabel="Change the payee" disabled={isTransfer} onPress={() => setEditing('payee')}>
        <MoneyCard style={styles.hero}>
          <View style={styles.heroTop}>
            {isTransfer ? (
              <View style={styles.transferIcon}>
                <Feather name="repeat" size={20} color={colors.heroText} />
              </View>
            ) : row.category ? (
              <CategoryIcon category={row.category.look} size={44} />
            ) : (
              <Initial name={transactionTitle(row)} size={44} />
            )}
            <View style={styles.grow}>
              <Text style={styles.heroTitle} numberOfLines={2}>
                {transactionTitle(row)}
              </Text>
              <Text style={styles.heroMuted} numberOfLines={1}>
                {isTransfer ? accounts : own ? `${own.amount < 0 ? 'From' : 'Into'} ${own.accountName}` : accounts}
              </Text>
            </View>
            {badge && <Text style={styles.badge}>{badge}</Text>}
          </View>
          <Text style={[styles.heroAmount, amount.color === colors.primary && { color: colors.heroAccent }]}>{amount.text}</Text>
          <Text style={styles.heroMuted}>
            {KIND_LABELS[tx.kind]} · {formatDay(tx.occurredAt)}, {formatTime(tx.occurredAt)}
          </Text>
        </MoneyCard>
      </Pressable>

      {tx.status === 'pending' && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{tx.reviewReason ? REVIEW_REASON_LABELS[tx.reviewReason] : 'Waiting for review'}</Text>
          <Button title="Confirm" onPress={() => confirmEntry(tx.id)} />
        </View>
      )}

      <Card>
        {!isTransfer && (
          <Line
            label="Category"
            value={row.category?.name ?? 'Pick a category'}
            warn={!row.category}
            note={row.category && why ? `${why}${ruleText ? `: ${ruleText}` : ''}` : undefined}
            onPress={editCategory}
            first
          />
        )}
        {paidFor && <Line label="Recurring" value={paidFor.name} note="This entry paid it" icon="chevron-right" onPress={() => router.push(`/recurring/${paidFor.id}`)} />}
        {refundOf && <Line label="Refund of" value="The earlier payment" icon="chevron-right" onPress={() => router.push(`/transaction/${refundOf}`)} />}
        {dispute && (
          <Line
            label="Disputed"
            value={dispute.state === 'open' ? 'Getting the money back' : dispute.state === 'money_back' ? 'Money back' : 'Closed'}
            warn={dispute.state === 'open'}
            icon="chevron-right"
            onPress={() => router.push(`/rescue/${tx.id}`)}
          />
        )}
        {!isTransfer && <Line label="Payee" value={tx.counterparty?.trim() || transactionTitle(row)} onPress={() => setEditing('payee')} />}
        <Line
          label={isTransfer ? 'From account' : 'Account'}
          value={isTransfer ? accounts : (own?.accountName ?? accounts)}
          first={isTransfer}
          onPress={twoLegs ? () => void openAccounts() : undefined}
        />
        <Line label="When" value={`${formatDay(tx.occurredAt)} · ${formatTime(tx.occurredAt)}`} onPress={() => pickDateTime(tx.occurredAt, (at) => void editEntry(tx.id, { occurredAt: at }).catch((e: unknown) => Alert.alert("Couldn't change the date", String(e instanceof Error ? e.message : e))))} />
        <Line label="Note" value={tx.note ?? 'Add a note'} muted={!tx.note} onPress={() => setEditing('note')} />
        {twoLegs && <Line label="Amount" value={formatAmount(Math.abs(own?.amount ?? 0), (own?.currency as CurrencyCode | undefined) ?? homeCurrency())} onPress={() => setEditing('amount')} />}
        {foreign && (
          // CAP-10: the bank sent a foreign amount; the rupee figure is the day's rate until the statement arrives.
          <Line
            label={isEstimated(tx) ? 'Paid abroad, estimated rate' : 'Paid abroad'}
            value={formatAmount(foreign.amount, foreign.currency)}
          />
        )}
      </Card>

      {/* AI-3: shown only while AI is on, for a business payee nothing else explained. */}
      {!isTransfer && !split && <ExplainCard tx={tx} askNow={explain === '1'} />}

      {items.length > 0 && (
        <Card>
          {items.map((v, i) => (
            <Pressable
              key={v.id}
              accessibilityRole="button"
              onPress={() => router.push(`/item/${v.id}`)}
              style={({ pressed }) => [styles.itemRow, i > 0 && styles.itemDivided, pressed && { opacity: 0.6 }]}
            >
              <Feather name="users" size={18} color={colors.secondary} />
              <Text style={styles.itemText} numberOfLines={2}>
                {v.kind === 'share' ? `${v.personName}'s share` : v.kind === 'loan' ? (v.flow === 'to_them' ? `Lent to ${v.personName}` : `Borrowed from ${v.personName}`) : v.flow === 'to_them' ? `Paid ${v.personName} back` : `${v.personName} paid you back`}
              </Text>
              <Text style={styles.itemAmount}>{formatAmount(v.amount, v.currency)}</Text>
            </Pressable>
          ))}
        </Card>
      )}

      {(canSplit || (canRecur && !paidFor) || canLend) && (
        <View style={styles.actions}>
          {canSplit && <Action icon="users" title={split ? 'Split again' : 'Split'} onPress={() => router.push(`/split?from=${tx.id}`)} />}
          {canRecur && !paidFor && <Action icon="repeat" title="Recurring" onPress={() => void openRecurring()} />}
          {canLend && <Action icon="corner-up-right" title={out ? 'I lent it' : 'I borrowed it'} onPress={() => router.push(`/item/new?from=${tx.id}&kind=loan`)} />}
          {canLend && <Action icon="corner-down-left" title={out ? 'I paid back' : 'Paid me back'} onPress={() => router.push(`/item/new?from=${tx.id}&kind=repayment`)} />}
        </View>
      )}

      <CategoryPicker
        visible={splitCategories !== null}
        categories={splitCategories ?? []}
        onPick={(node) => {
          setSplitCategories(null);
          setEntryCategory(tx.id, node.id).catch((e: unknown) => Alert.alert("Couldn't change it", String(e instanceof Error ? e.message : e)));
        }}
        onClose={() => setSplitCategories(null)}
      />

      <Text style={styles.section}>HISTORY</Text>
      <View style={styles.timeline}>
        {[...tx.sources]
          .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
          .map((s) => (
            <SourceStep key={s.id} source={s} currency={(own?.currency as CurrencyCode | undefined) ?? homeCurrency()} />
          ))}
        {why && !isTransfer && <Step icon="tag" title={`Category: ${why.charAt(0).toLowerCase()}${why.slice(1)}`} detail={ruleText || undefined} />}
        {userSet.length > 0 && <Step icon="edit-3" title={`You set the ${userSet.join(', ')}`} detail="Automation won't change what you set" last />}
      </View>

      <EditFieldSheet row={row} field={editing} onClose={() => setEditing(null)} />
      <AccountPicker
        visible={pickingAccount}
        title={isTransfer ? 'From account' : 'Account'}
        accounts={accountChoices}
        onPick={(picked) => {
          setPickingAccount(false);
          editEntry(tx.id, { accountId: picked.account.id }).catch((e: unknown) => Alert.alert("Couldn't change the account", String(e instanceof Error ? e.message : e)));
        }}
        onClose={() => setPickingAccount(false)}
      />
      <Sheet visible={recurringChoices !== null} onClose={() => setRecurringChoices(null)} title="Which recurring payment is this?">
        <Text style={styles.small}>Picking one counts this entry as its latest payment, moves its next due date on and gives this entry its category.</Text>
        <ScrollView style={styles.choiceList}>
          {(recurringChoices ?? []).map((item) => (
            <MenuItem key={item.id} icon="repeat" title={`${item.name} · ${recurringAmount(item)}`} onPress={() => linkTo(item)} />
          ))}
          <MenuItem
            icon="plus"
            title="A new recurring payment"
            onPress={() => {
              setRecurringChoices(null);
              router.push(`/recurring/new?from=${tx.id}`);
            }}
          />
        </ScrollView>
      </Sheet>
      <Sheet visible={more} onClose={() => setMore(false)}>
        {isTransfer && (
          <MenuItem
            icon="git-branch"
            title="Not a transfer"
            onPress={() => {
              setMore(false);
              // Decision 0063: back to its own payments; this one keeps the money-out side.
              void notATransfer(tx.id).catch((e) => Alert.alert("Couldn't split it", toError(e).message));
            }}
          />
        )}
        {out && !dispute && (
          <MenuItem
            icon="shield"
            title="I didn't make this payment"
            onPress={() => {
              setMore(false);
              router.push(`/rescue/${tx.id}`);
            }}
          />
        )}
        {!isTransfer && (tx.kind === 'expense' || tx.kind === 'income') && tx.counterparty && (
          <MenuItem
            icon="user-plus"
            title="Link to a contact"
            onPress={() => {
              setMore(false);
              setLinking(true);
            }}
          />
        )}
        <MenuItem icon="trash-2" title="Remove entry" danger onPress={remove} />
      </Sheet>
      <LinkContactSheet transactionId={linking ? tx.id : null} onClose={() => setLinking(false)} onError={(message) => Alert.alert("Couldn't link it", message)} />
    </ScrollView>
  );
}

type FeatherName = React.ComponentProps<typeof Feather>['name'];

function Line(props: { label: string; value: string; note?: string; muted?: boolean; warn?: boolean; first?: boolean; icon?: FeatherName; onPress?: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole={props.onPress ? 'button' : undefined}
      accessibilityLabel={props.onPress ? `${props.label}: ${props.value}. Change` : undefined}
      disabled={!props.onPress}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, !props.first && styles.divided, pressed && styles.pressed]}
    >
      <Text style={styles.lineLabel}>{props.label}</Text>
      <View style={styles.grow}>
        <Text style={[styles.rowValue, props.muted && styles.mutedValue, props.warn && styles.warnValue]}>{props.value}</Text>
        {props.note && <Text style={styles.small}>{props.note}</Text>}
      </View>
      {props.onPress && <Feather name={props.icon ?? 'edit-2'} size={15} color={colors.muted} />}
    </Pressable>
  );
}

function Action({ icon, title, onPress }: { icon: FeatherName; title: string; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Feather name={icon} size={16} color={colors.text} />
      <Text style={styles.actionText} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

function MenuItem({ icon, title, danger, onPress }: { icon: FeatherName; title: string; danger?: boolean; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}>
      <Feather name={icon} size={20} color={danger ? colors.danger : colors.text} />
      <Text style={[styles.menuText, danger && { color: colors.danger }]}>{title}</Text>
    </Pressable>
  );
}

function Step({ icon, title, detail, last, children }: { icon: FeatherName; title: string; detail?: string; last?: boolean; children?: React.ReactNode }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.step}>
      <View style={styles.stepRail}>
        <View style={styles.stepDot}>
          <Feather name={icon} size={12} color={colors.primary} />
        </View>
        {!last && <View style={styles.stepLine} />}
      </View>
      <View style={[styles.grow, styles.stepBody]}>
        <Text style={styles.stepTitle}>{title}</Text>
        {detail && <Text style={styles.small}>{detail}</Text>}
        {children}
      </View>
    </View>
  );
}

/** Where the entry came from. Tapping an SMS shows what it said; its text never leaves the phone. */
function SourceStep({ source, currency }: { source: LedgerSource; currency: CurrencyCode }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const fields = source.parsedFields as { template?: string; reference?: string | null; amount?: number; counterparty?: string | null };
  const title =
    source.kind === 'sms' || source.kind === 'shortcut'
      ? `${source.sender ? `${source.sender} ` : 'Bank '}SMS read`
      : source.kind === 'notification'
        ? `${source.sender ?? 'App'} notification read`
        : source.kind === 'manual'
          ? 'You added it'
          : source.kind === 'statement'
            ? 'From a bank statement'
            : `From ${source.kind.replace(/_/g, ' ')}`;
  const detail = [
    `${formatDay(source.receivedAt)}, ${formatTime(source.receivedAt)}`,
    source.kind === 'sms' ? 'the text stays on this phone' : null,
    source.kind !== 'manual' ? `${Math.round(source.confidence * 100)}% sure` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const expandable = source.kind !== 'manual';
  return (
    <Pressable accessibilityRole={expandable ? 'button' : undefined} accessibilityState={expandable ? { expanded: open } : undefined} disabled={!expandable} onPress={() => setOpen(!open)}>
      <Step icon={source.kind === 'manual' ? 'plus' : 'message-circle'} title={title} detail={detail}>
        {open && (
          <View style={styles.sourceMore}>
            {/* LED-8: what the message said, even after the user edited the entry. */}
            <Text style={styles.small}>
              Read as {typeof fields.amount === 'number' ? formatMoney(fields.amount, currency) : '?'}
              {fields.counterparty ? ` · ${fields.counterparty}` : ''}
              {fields.template ? ` · by ${fields.template}` : ''}
              {fields.reference ? ` · ref ${fields.reference}` : ''}
            </Text>
            {source.rawText && (
              <Text selectable style={styles.raw}>
                {source.rawText}
              </Text>
            )}
          </View>
        )}
      </Step>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 48, gap: 14 },
  moreButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  hero: { gap: 10 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  transferIcon: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.heroTrack, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 17, fontWeight: '600', color: colors.heroText },
  heroMuted: { fontSize: 13, color: colors.heroMuted, marginTop: 2 },
  badge: { fontSize: 11, fontWeight: '600', color: colors.heroAccent, backgroundColor: colors.heroPill, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  heroAmount: { fontSize: 40, fontWeight: '700', letterSpacing: -1, color: colors.heroText, ...figures },
  small: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 17 },
  choiceList: { flexGrow: 0 },
  banner: { padding: 16, borderRadius: radius.lg, backgroundColor: colors.warningSurface, gap: 12 },
  bannerText: { fontSize: 14, fontWeight: '500', color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 12 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  pressed: { backgroundColor: colors.pressed },
  grow: { flex: 1, minWidth: 0 },
  lineLabel: { width: 76, fontSize: 13, color: colors.muted },
  rowValue: { fontSize: 15, fontWeight: '500', color: colors.text },
  mutedValue: { fontWeight: '400', color: colors.muted },
  warnValue: { color: colors.warning, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 8 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 10 },
  itemDivided: { borderTopWidth: 1, borderTopColor: colors.divider },
  itemText: { flex: 1, fontSize: 14, color: colors.text },
  itemAmount: { fontSize: 14, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  actionText: { fontSize: 13, fontWeight: '600', color: colors.text },
  section: { fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 0.3, marginTop: 4 },
  timeline: { paddingLeft: 2 },
  step: { flexDirection: 'row', gap: 12 },
  stepRail: { alignItems: 'center', width: 24 },
  stepDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.primarySurface, alignItems: 'center', justifyContent: 'center' },
  stepLine: { flex: 1, width: 2, minHeight: 12, backgroundColor: colors.divider, marginVertical: 2 },
  stepBody: { paddingBottom: 14 },
  stepTitle: { fontSize: 14, fontWeight: '500', color: colors.text, marginTop: 2 },
  sourceMore: { marginTop: 6, gap: 6 },
  raw: { fontSize: 13, color: colors.text, lineHeight: 19, padding: 10, borderRadius: radius.sm, backgroundColor: colors.subtle },
  detailsToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44 },
  detailsText: { fontSize: 13, color: colors.muted },
  postings: { padding: 16, gap: 8 },
  posting: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  postingText: { fontSize: 14, color: colors.text, flex: 1 },
  postingAmount: { fontSize: 14, color: colors.text, ...figures },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 4 },
  menuText: { fontSize: 15, fontWeight: '500', color: colors.text },
}));
