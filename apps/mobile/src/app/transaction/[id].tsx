import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { AccountPicker } from '@/components/account-picker';
import { CategoryIcon } from '@/components/category-icon';
import { CategoryPicker } from '@/components/category-picker';
import { pickDateTime } from '@/components/date-fields';
import { EditFieldSheet, ownLeg, type EditField } from '@/components/edit-field-sheet';
import { formatAmount, formatWhen } from '@/components/format';
import { displayAmount, transactionTitle } from '@/components/transaction-item';
import { Button, ErrorText, figures, makeStyles, useColors } from '@/components/ui';
import { useCategoryChange } from '@/components/use-category-change';
import { whyLabel } from '@/components/why';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { editEntry } from '@/lib/entries';
import { toError } from '@/lib/errors';
import { onLedgerChange } from '@/lib/events';
import { deleteTransaction, getTransaction, listAccountBalances, type AccountBalance, type TransactionRow } from '@/lib/ledger';
import { itemsOnEntry, setEntryCategory, type ItemView } from '@/lib/shared';

const SOURCE_LABELS: Record<string, string> = {
  sms: 'Bank SMS',
  notification: 'UPI app',
  statement: 'Statement',
  manual: 'Added by you',
};

/**
 * LED-2, LED-8: one entry, with a line per field that opens just that field
 * to change it, where it came from, why it has its category (CAT-6), and
 * Delete. Decision 0026: the shared items it is the user's side of, and
 * Split, I lent it or Paid back for a plain payment. The history of changes
 * comes over from v1 later.
 */
export default function Entry() {
  const colors = useColors();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [row, setRow] = useState<TransactionRow | null | undefined>(undefined);
  const [editing, setEditing] = useState<EditField | null>(null);
  const [picking, setPicking] = useState<'account' | null>(null);
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  // CAT-3: a picked category counts against the rule that guessed, and offers a rule of its own.
  const { picker, change: changeCategory } = useCategoryChange();
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ItemView[]>([]);
  // An entry carrying shared items has people's legs besides its category; its category changes as a whole.
  const [splitCategories, setSplitCategories] = useState<CategoryNode[] | null>(null);

  const load = useCallback(() => {
    getTransaction(id).then(setRow, () => setRow(null));
    itemsOnEntry(id).then(setItems, () => setItems([]));
  }, [id]);

  useEffect(() => {
    load();
    return onLedgerChange(load);
  }, [load]);

  if (row === undefined) return <View style={styles.screen} />;
  if (row === null) {
    return (
      <View style={[styles.screen, styles.container]}>
        <Text style={styles.meta}>This entry was removed.</Text>
      </View>
    );
  }

  const { tx } = row;
  const transfer = tx.kind === 'transfer';
  const own = ownLeg(row);
  const amount = displayAmount(row, colors);
  // Only an entry with two postings can have its money changed here (LED-8).
  const simple = tx.postings.length === 2;
  // Money out can be split, lent or a repayment; money in a loan or a repayment.
  const plainPayment = (tx.kind === 'expense' || tx.kind === 'income') && row.legs.length === 1;
  const out = plainPayment && row.legs[0]!.amount < 0;
  const split = items.length > 0 || (tx.postings.length > 2 && tx.kind === 'expense');
  const canSplit = out && tx.kind === 'expense';
  const canLend = plainPayment && !split && simple;

  async function change(edit: Parameters<typeof editEntry>[1]) {
    setError(null);
    try {
      await editEntry(tx.id, edit);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that on this phone. Try again.");
    }
  }

  async function openAccounts() {
    setAccounts(await listAccountBalances());
    setPicking('account');
  }

  const openCategories = () => changeCategory(tx.id, tx.kind === 'income' ? 'income' : 'expense', tx.counterparty);

  async function openSplitCategories() {
    const flow = tx.kind === 'income' ? 'income' : 'expense';
    setSplitCategories((await listCategories()).filter((c) => c.flow === flow));
  }

  function confirmDelete() {
    Alert.alert('Delete this entry?', 'Its account balance goes back to what it was without it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteTransaction(tx.id).then(() => router.back(), () => setError("Couldn't delete it on this phone. Try again."));
        },
      },
    ]);
  }

  const source = tx.sources[0];
  return (
    <>
      <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
        <View style={styles.summary}>
          <Text style={styles.title} numberOfLines={2}>
            {transactionTitle(row)}
          </Text>
          <Text style={[styles.amount, figures, { color: amount.color }]}>{amount.text}</Text>
          {source && <Text style={styles.meta}>{SOURCE_LABELS[source.kind] ?? 'Added'}</Text>}
        </View>

        {simple && <Line icon="hash" label="Amount" value={amount.text} onPress={() => setEditing('amount')} />}
        {!transfer && <Line icon="user" label="Payee" value={tx.counterparty ?? 'Add a payee'} onPress={() => setEditing('payee')} />}
        {!transfer && simple && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Category: ${row.category?.name ?? 'none'}`} onPress={openCategories} style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
            <CategoryIcon category={row.category?.look ?? null} size={28} />
            <View style={styles.lineText}>
              <Text style={styles.label}>Category</Text>
              <Text style={styles.value}>{row.category?.name ?? 'Pick a category'}</Text>
              {whyLabel(tx) && <Text style={styles.label}>{whyLabel(tx)}</Text>}
            </View>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        )}
        {!transfer && !simple && items.length > 0 && (
          <Line icon="tag" label="Category, your part" value={row.category?.name ?? 'Pick a category'} onPress={() => void openSplitCategories()} />
        )}
        {own && (
          <Line
            icon="credit-card"
            label={transfer ? 'From' : own.amount < 0 ? 'Paid from' : 'Into'}
            value={own.accountName}
            onPress={simple ? () => void openAccounts() : undefined}
          />
        )}
        {transfer && row.legs.find((l) => l.amount > 0) && <Line icon="arrow-right" label="To" value={row.legs.find((l) => l.amount > 0)!.accountName} />}
        <Line icon="calendar" label="When" value={formatWhen(tx.occurredAt)} onPress={() => pickDateTime(tx.occurredAt, (at) => void change({ occurredAt: at }))} />
        <Line icon="edit-3" label="Note" value={tx.note ?? 'Add a note'} onPress={() => setEditing('note')} />

        {items.map((v) => (
          <Line
            key={v.id}
            icon="users"
            label={formatAmount(v.amount, v.currency)}
            value={
              v.kind === 'share'
                ? `${v.personName}'s share`
                : v.kind === 'loan'
                  ? v.flow === 'to_them'
                    ? `Lent to ${v.personName}`
                    : `Borrowed from ${v.personName}`
                  : v.flow === 'to_them'
                    ? `Paid ${v.personName} back`
                    : `${v.personName} paid you back`
            }
            onPress={() => router.push(`/item/${v.id}`)}
          />
        ))}
        {canSplit && <Line icon="users" label="With others" value={split ? 'Split again' : 'Split'} onPress={() => router.push(`/split?from=${tx.id}`)} />}
        {canLend && (
          <Line icon="corner-up-right" label="With someone" value={out ? 'I lent it' : 'I borrowed it'} onPress={() => router.push(`/item/new?from=${tx.id}&kind=loan`)} />
        )}
        {canLend && (
          <Line
            icon="corner-down-left"
            label="With someone"
            value={out ? 'I paid back' : 'Paid me back'}
            onPress={() => router.push(`/item/new?from=${tx.id}&kind=repayment`)}
          />
        )}

        {error && <ErrorText>{error}</ErrorText>}
        <View style={styles.actions}>
          <Button title="Delete entry" variant="secondary" onPress={confirmDelete} />
        </View>
      </ScrollView>

      <EditFieldSheet row={row} field={editing} onClose={() => setEditing(null)} />
      <AccountPicker
        visible={picking === 'account'}
        title={transfer ? 'From' : own && own.amount < 0 ? 'Paid from' : 'Into'}
        accounts={accounts.filter((b) => !own || b.account.currency === own.currency)}
        exclude={own ? [own.accountId] : []}
        onPick={(b) => {
          setPicking(null);
          void change({ accountId: b.account.id });
        }}
        onClose={() => setPicking(null)}
      />
      <CategoryPicker
        visible={splitCategories !== null}
        categories={splitCategories ?? []}
        onPick={(node) => {
          setSplitCategories(null);
          setEntryCategory(tx.id, node.id).catch((e) => setError(toError(e).message));
        }}
        onClose={() => setSplitCategories(null)}
      />
      {picker}
    </>
  );
}

function Line(props: { icon: ComponentProps<typeof Feather>['name']; label: string; value: string; onPress?: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole={props.onPress ? 'button' : undefined}
      accessibilityLabel={`${props.label}: ${props.value}`}
      onPress={props.onPress}
      disabled={!props.onPress}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
    >
      <View style={styles.lineIcon}>
        <Feather name={props.icon} size={16} color={colors.muted} />
      </View>
      <View style={styles.lineText}>
        <Text style={styles.label}>{props.label}</Text>
        <Text style={styles.value}>{props.value}</Text>
      </View>
      {props.onPress && <Feather name="chevron-right" size={18} color={colors.muted} />}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 48, gap: 4 },
  summary: { alignItems: 'center', gap: 4, paddingVertical: 16 },
  title: { fontSize: 17, fontWeight: '600', color: colors.text, textAlign: 'center' },
  amount: { fontSize: 32, fontWeight: '700' },
  meta: { fontSize: 13, color: colors.muted },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 4, borderRadius: 12 },
  pressed: { backgroundColor: colors.pressed },
  lineIcon: { width: 28, alignItems: 'center' },
  lineText: { flex: 1, minWidth: 0 },
  label: { fontSize: 12, color: colors.muted },
  value: { fontSize: 15, color: colors.text },
  actions: { marginTop: 24 },
}));
