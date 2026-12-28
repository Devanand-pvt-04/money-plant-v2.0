import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { complaintText, decisionBy, dateOf, type CurrencyCode } from '@money-plant/core';
import { Text } from '@/components/text';
import { ExplainCard } from '@/components/explain-card';
import { formatAmount, formatDate, formatDay, formatTime } from '@/components/format';
import { transactionTitle } from '@/components/transaction-item';
import { Button, Card, MoneyCard, figures, radius, useColors, makeStyles } from '@/components/ui';
import {
  clockFor,
  dropDispute,
  entryAccount,
  getDispute,
  remindCreditBack,
  setDisputeState,
  setRefs,
  setStep,
  startDispute,
  type Dispute,
  type RescueStep,
} from '@/lib/disputes';
import { toError } from '@/lib/errors';
import { cleanPhone, helplines, setHelpline } from '@/lib/helplines';
import { getTransaction, type TransactionRow } from '@/lib/ledger';
import { displayName, getMe } from '@/lib/me';
import { useLedger } from '@/lib/use-ledger';
import { homeCurrency } from '@/lib/home-currency';

const PORTAL = 'https://cybercrime.gov.in';

interface Loaded {
  row: TransactionRow;
  dispute: Dispute;
  account: Awaited<ReturnType<typeof entryAccount>>;
  helpline: string | null;
  name: string | null;
}

/**
 * HOME-7 (decision 0064): fraud rescue for one entry. Opening it starts the
 * dispute (and brings back an entry a one-tap "Not mine" removed). A clock
 * for the zero-liability deadline by the debit's own date, then the steps in
 * order. Nothing is sent for the user: calls open the dialer and the
 * complaint goes through the share sheet, where Copy is one of the choices.
 */
export default function Rescue() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const styles = useStyles();
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    startDispute(id)
      .then(() => setStarted(true))
      .catch((e) => setError(toError(e).message));
  }, [id]);

  const { data } = useLedger<Loaded | null>(
    async () => {
      if (!started) return null;
      const [row, account, lines, me] = await Promise.all([getTransaction(id), entryAccount(id), helplines(), getMe().catch(() => null)]);
      const dispute = await getDispute(id);
      if (!row || !dispute) return null;
      return { row, dispute, account, helpline: account ? (lines[account.id] ?? null) : null, name: me ? displayName(me) || null : null };
    },
    null,
    'rescue',
  );

  if (error) return <Text style={styles.body}>{error}</Text>;
  if (!data) return <View style={styles.container} />;

  const { row, dispute, account } = data;
  const tx = row.tx;
  const leg = row.legs[0];
  const currency = (leg?.currency as CurrencyCode | undefined) ?? homeCurrency();
  const amount = formatAmount(Math.abs(leg?.amount ?? 0), currency);
  const payee = tx.counterparty?.trim() || null;
  const reference = tx.sources.map((s) => s.parsedFields.reference).find((r): r is string => typeof r === 'string' && r !== '') ?? null;
  const isCard = account?.type === 'credit_card';
  const accountLine = account ? `${isCard ? 'Card' : 'Account'} ${account.last4 ? `ending ${account.last4}` : account.name}` : null;
  const clock = clockFor(tx.occurredAt);
  const open = dispute.state === 'open';
  const fail = (e: unknown) => Alert.alert("Couldn't save it", toError(e).message);

  const tick = (step: RescueStep) => void setStep(id, step, !dispute.steps[step]).catch(fail);
  const call = (number: string) => void Linking.openURL(`tel:${cleanPhone(number).replace(/[ -]/g, '')}`).catch(() => Alert.alert('No dialer', `Call ${number} from your phone.`));
  const complaint = complaintText({ amount, when: `${formatDate(tx.occurredAt)}, ${formatTime(tx.occurredAt)}`, payee, reference, account: accountLine, name: data.name });

  async function bankTold() {
    await setStep(id, 'bank', !dispute.steps.bank);
    if (!dispute.steps.bank) {
      const by = await remindCreditBack(id, tx.occurredAt, isCard);
      Alert.alert('Reminder set', `The bank should credit the money back for now by ${formatDay(`${by}T10:00:00`)}. You'll get a reminder that day.`);
    }
  }

  // The first step not done yet is the one shown open.
  const next = (['block', 'call1930', 'portal', 'bank'] as const).find((s) => !dispute.steps[s]) ?? null;
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <MoneyCard>
        <Text style={styles.heroLabel}>{open ? 'Payment you didn’t make' : dispute.state === 'money_back' ? 'Money back' : 'Closed'}</Text>
        <Text style={[styles.heroAmount, figures]}>{amount}</Text>
        <Text style={styles.heroLine} numberOfLines={2}>
          {transactionTitle(row)} · {formatDay(tx.occurredAt)}, {formatTime(tx.occurredAt)}
          {accountLine ? ` · ${accountLine}` : ''}
        </Text>
        {open && (
          <View style={styles.clock}>
            {clock.daysLeft >= 0 ? (
              <>
                <Text style={styles.clockTitle}>
                  {clock.daysLeft === 0 ? 'Report to your bank today' : `Report to your bank by ${formatDay(`${clock.zeroBy}T12:00:00`)}`}
                </Text>
                <Text style={styles.clockText}>
                  Reported by then, you lose nothing when the fraud wasn’t your doing. {clock.rule.after}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.clockTitle}>Report anyway, today</Text>
                <Text style={styles.clockText}>The zero-loss window has passed, but reporting still limits what you lose. {clock.rule.after}</Text>
              </>
            )}
          </View>
        )}
      </MoneyCard>

      {open && (
        <>
          <Card>
            <StepRow n={1} done={!!dispute.steps.block} current={next === 'block'} title="Block the card or UPI" detail="Stop more money leaving. Your bank's app can usually block it too." onTick={() => tick('block')}>
              <HelplineField accountId={account?.id ?? null} saved={data.helpline} onCall={call} />
            </StepRow>
            <StepRow n={2} done={!!dispute.steps.call1930} current={next === 'call1930'} title="Call 1930" detail="The national cyber fraud helpline. Calling within hours can freeze the money where it went." onTick={() => tick('call1930')}>
              <View style={styles.buttons}>
                <Button title="Call 1930" onPress={() => call('1930')} />
              </View>
              <RefField label="Acknowledgement number" value={dispute.cyberRef} onSave={(v) => void setRefs(id, { cyberRef: v }).catch(fail)} />
            </StepRow>
            <StepRow n={3} done={!!dispute.steps.portal} current={next === 'portal'} title="Report on cybercrime.gov.in" detail="The official complaint. Keep the acknowledgement number." onTick={() => tick('portal')}>
              <View style={styles.buttons}>
                <Button title="Open the portal" variant="secondary" onPress={() => void Linking.openURL(PORTAL).catch(() => {})} />
              </View>
            </StepRow>
            <StepRow n={4} done={!!dispute.steps.bank} current={next === 'bank'} title="Complain to the bank in writing" detail="Send this by email or the bank's app, and ask for a complaint number." onTick={() => void bankTold().catch(fail)} last>
              <View style={styles.complaint}>
                <Text style={styles.complaintText} selectable>
                  {complaint}
                </Text>
              </View>
              <View style={styles.buttons}>
                <Button title="Share or copy" variant="secondary" onPress={() => void Share.share({ message: complaint })} />
              </View>
              <RefField label="Bank's complaint number" value={dispute.bankRef} onSave={(v) => void setRefs(id, { bankRef: v }).catch(fail)} />
              {dispute.steps.bank && (
                <Text style={styles.small}>
                  The bank must decide by {formatDay(`${decisionBy(dateOf(tx.occurredAt), dateOf(dispute.steps.bank), false)}T12:00:00`)}.
                </Text>
              )}
            </StepRow>
          </Card>

          {/* AI-3: a plain name for a cryptic payee, to tell a forgotten subscription from fraud. Off without AI. */}
          <ExplainCard tx={tx} />
        </>
      )}

      <View style={styles.actions}>
        {open ? (
          <>
            <Button title="Money came back" variant="secondary" onPress={() => void setDisputeState(id, 'money_back').catch(fail)} />
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() =>
                Alert.alert('You made it after all?', 'The dispute is removed. The entry stays as it is.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Yes, it was me', onPress: () => void dropDispute(id).then(() => router.back()).catch(fail) },
                ])
              }
            >
              <Text style={styles.link}>It was me after all</Text>
            </Pressable>
          </>
        ) : (
          <Button title="Open again" variant="secondary" onPress={() => void setDisputeState(id, 'open').catch(fail)} />
        )}
        {open && (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void setDisputeState(id, 'closed').catch(fail)}>
            <Text style={styles.link}>Close without the money</Text>
          </Pressable>
        )}
      </View>

      <Text style={styles.small}>
        Guidance from {clock.rule.source}, the rule for a debit on this date. Not legal advice: your bank and the full directions decide. Started{' '}
        {formatDay(dispute.reportedAt)}.
      </Text>
      <Text style={[styles.small, { color: colors.muted }]}>Money Plant never calls, sends or shares anything for you.</Text>
    </ScrollView>
  );
}

/**
 * One step. Only the next step not done is open, so a worried user sees one
 * thing to do at a time; any other opens with a tap on its title. The circle
 * ticks it.
 */
function StepRow(props: { n: number; done: boolean; current: boolean; title: string; detail: string; onTick: () => void; last?: boolean; children?: React.ReactNode }) {
  const colors = useColors();
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const open = props.current || expanded;
  return (
    <View style={[styles.step, !props.last && styles.stepDivided]}>
      <View style={styles.stepHead}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: props.done }}
          accessibilityLabel={`${props.title}. ${props.done ? 'Done' : 'Not done'}`}
          onPress={props.onTick}
          hitSlop={8}
          style={[styles.tick, props.done && { backgroundColor: colors.primary, borderColor: colors.primary }]}
        >
          {props.done ? <Feather name="check" size={16} color={colors.onInk} /> : <Text style={styles.tickNumber}>{props.n}</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setExpanded(!expanded)} disabled={props.current} style={styles.stepText}>
          <Text style={[styles.stepTitle, props.done && styles.stepDone]}>{props.title}</Text>
          {open && <Text style={styles.small}>{props.detail}</Text>}
        </Pressable>
        {!props.current && <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />}
      </View>
      {open && props.children && <View style={styles.stepBody}>{props.children}</View>}
    </View>
  );
}

function HelplineField(props: { accountId: string | null; saved: string | null; onCall: (n: string) => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [editing, setEditing] = useState(!props.saved);
  const [value, setValue] = useState(props.saved ?? '');
  if (!props.accountId) return <Text style={styles.small}>Call the number on the back of your card or on your bank's website.</Text>;
  if (props.saved && !editing) {
    return (
      <View style={styles.buttons}>
        <Button title={`Call ${props.saved}`} onPress={() => props.onCall(props.saved!)} />
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setEditing(true)}>
          <Text style={styles.link}>Change number</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.field}>
      <Text style={styles.small}>Your bank's helpline, from the back of the card or the bank's website. Saved for next time.</Text>
      <View style={styles.inline}>
        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder="Helpline number"
          placeholderTextColor={colors.muted}
          keyboardType="phone-pad"
          style={styles.input}
          accessibilityLabel="Bank helpline number"
        />
        <Button
          title="Save and call"
          disabled={!cleanPhone(value)}
          onPress={() => {
            const number = cleanPhone(value);
            void setHelpline(props.accountId!, number).then(() => {
              setEditing(false);
              props.onCall(number);
            });
          }}
        />
      </View>
    </View>
  );
}

function RefField(props: { label: string; value: string | null; onSave: (v: string) => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [value, setValue] = useState(props.value ?? '');
  useEffect(() => setValue(props.value ?? ''), [props.value]);
  return (
    <View style={styles.field}>
      <Text style={styles.small}>{props.label}</Text>
      <TextInput
        value={value}
        onChangeText={setValue}
        onEndEditing={() => value !== (props.value ?? '') && props.onSave(value)}
        placeholder="Add it when you have it"
        placeholderTextColor={colors.muted}
        autoCapitalize="characters"
        maxLength={100}
        style={styles.input}
        accessibilityLabel={props.label}
      />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  body: { padding: 16, fontSize: 15, color: colors.text },
  heroLabel: { fontSize: 13, color: colors.heroMuted },
  heroAmount: { fontSize: 32, fontWeight: '700', color: colors.heroText, marginTop: 2 },
  heroLine: { fontSize: 14, color: colors.heroMuted, marginTop: 4 },
  clock: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.heroLine, gap: 4 },
  clockTitle: { fontSize: 17, fontWeight: '600', color: colors.heroWarning },
  clockText: { fontSize: 13, color: colors.heroMuted, lineHeight: 19 },
  step: { paddingVertical: 12, gap: 10 },
  stepDivided: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  stepHead: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  tick: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  tickNumber: { fontSize: 13, fontWeight: '600', color: colors.secondary },
  stepText: { flex: 1, gap: 2 },
  stepTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  stepDone: { color: colors.muted, textDecorationLine: 'line-through' },
  stepBody: { paddingLeft: 40, gap: 10 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' },
  inline: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  field: { gap: 6 },
  input: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  complaint: { backgroundColor: colors.subtle, borderRadius: radius.sm, padding: 12 },
  complaintText: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
  actions: { gap: 14, alignItems: 'flex-start' },
  link: { fontSize: 15, fontWeight: '600', color: colors.primary },
  small: { fontSize: 13, color: colors.secondary, lineHeight: 19 },
}));
