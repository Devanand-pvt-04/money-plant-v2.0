import { useState, type ComponentProps } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import type { PatternMatch, Rule } from '@money-plant/categoriser';
import { AccountPicker } from './account-picker';
import { OptionRow } from './option-row';
import { Sheet } from './sheet';
import { Button, radius, useColors, makeStyles } from './ui';
import { acceptPattern, acceptWidening, askFirst, declinePattern, keepAsking, keepPattern, pausePattern, trustPattern } from '@/lib/entries';
import { listAccountBalances, type AccountBalance } from '@/lib/ledger';
import { ignoreSender, linkSender, type CaptureQuestions } from '@/lib/senders';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Try again.');

export interface Proposal {
  rule: Rule & { match: PatternMatch };
  text: string;
  category: string;
  /** Decision 0033: the pattern this proposal widens, described as it is now. */
  widens: { id: string; text: string } | null;
}

/** Decision 0033: a pattern the user keeps correcting. */
export interface PauseOffer {
  rule: Rule;
  text: string;
  category: string;
}

/**
 * Questions Review asks besides "looks right". Balance gaps and cards in
 * credit join with the accounts and cards piece, and suggested recurring
 * payments with the recurring piece.
 */
export interface ReviewQuestions {
  proposals: Proposal[];
  pauses: PauseOffer[];
  /** Decision 0037: patterns that ask first but keep being right. */
  trusts: PauseOffer[];
  questions: CaptureQuestions;
}

export function questionCount(q: ReviewQuestions): number {
  return q.proposals.length + q.pauses.length + q.trusts.length + q.questions.senders.length;
}

type FeatherName = ComponentProps<typeof Feather>['name'];

/** Which question's sheet is open. */
type Open = { kind: 'sender'; sender: string } | { kind: 'pattern'; rule: string } | { kind: 'pause'; rule: string } | { kind: 'trust'; rule: string };

/**
 * Decision 0028: everything in Review that needs an answer other than "looks
 * right", as one-line rows in a tinted panel. Each opens a sheet with its
 * choices; the user always chooses (decision 0024).
 */
export function QuestionsPanel({ data, onError }: { data: ReviewQuestions; onError: (message: string) => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState<Open | null>(null);
  const [picking, setPicking] = useState<{ sender: string; name: string; accounts: AccountBalance[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(null);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    work()
      .then(close)
      .catch((e) => onError(message(e)))
      .finally(() => setBusy(false));
  };
  if (questionCount(data) === 0) return null;

  const rows: { key: string; icon: FeatherName; title: string; meta: string; action: string; open: Open }[] = [
    ...data.questions.senders.map((s) => ({
      key: `sender:${s.sender}`,
      icon: 'message-square' as const,
      title: `New sender ${s.name}`,
      meta: `${s.waiting} ${s.waiting === 1 ? 'message waits' : 'messages wait'} for their account`,
      action: 'Pick',
      open: { kind: 'sender' as const, sender: s.sender },
    })),
    ...data.proposals.map((p) => ({
      key: `pattern:${p.rule.id}`,
      icon: 'zap' as const,
      title: p.widens ? `Update pattern: ${p.category}` : `New pattern: ${p.category}`,
      meta: p.text,
      action: 'See',
      open: { kind: 'pattern' as const, rule: p.rule.id },
    })),
    ...data.pauses.map((p) => ({
      key: `pause:${p.rule.id}`,
      icon: 'pause-circle' as const,
      title: `Pattern often corrected: ${p.category}`,
      meta: `Changed ${p.rule.misses} times, kept ${p.rule.hits}`,
      action: 'See',
      open: { kind: 'pause' as const, rule: p.rule.id },
    })),
    ...data.trusts.map((p) => ({
      key: `trust:${p.rule.id}`,
      icon: 'check-circle' as const,
      title: `Pattern often right: ${p.category}`,
      meta: `Kept ${p.rule.hits} times, changed ${p.rule.misses}`,
      action: 'See',
      open: { kind: 'trust' as const, rule: p.rule.id },
    })),
  ];

  const sender = open?.kind === 'sender' ? data.questions.senders.find((s) => s.sender === open.sender) : undefined;
  const pattern = open?.kind === 'pattern' ? data.proposals.find((p) => p.rule.id === open.rule) : undefined;
  const pause = open?.kind === 'pause' ? data.pauses.find((p) => p.rule.id === open.rule) : undefined;
  const trust = open?.kind === 'trust' ? data.trusts.find((p) => p.rule.id === open.rule) : undefined;

  async function pickAccount(target: { sender: string; name: string }) {
    close();
    try {
      setPicking({ ...target, accounts: await listAccountBalances() });
    } catch (e) {
      onError(message(e));
    }
  }

  return (
    <View style={styles.panel}>
      {rows.map((row, i) => (
        <Pressable
          key={row.key}
          accessibilityRole="button"
          onPress={() => setOpen(row.open)}
          style={({ pressed }) => [styles.row, i > 0 && styles.divided, pressed && styles.pressed]}
        >
          <Feather name={row.icon} size={20} color={colors.warning} />
          <View style={styles.grow}>
            <Text style={styles.title} numberOfLines={1}>
              {row.title}
            </Text>
            <Text style={styles.meta} numberOfLines={2}>
              {row.meta}
            </Text>
          </View>
          <Text style={styles.action}>{row.action}</Text>
        </Pressable>
      ))}

      <Sheet visible={!!sender} onClose={close} title={sender ? `Messages from ${sender.name}` : undefined}>
        {sender && (
          <>
            <Text style={styles.body}>
              {sender.waiting} {sender.waiting === 1 ? "message doesn't" : "messages don't"} say which of your accounts {sender.waiting === 1 ? 'it is' : 'they are'} for.
              Nothing is added until you pick one.
            </Text>
            <OptionRow
              icon="link"
              title="Pick the account"
              meta="Every message from this sender goes there"
              disabled={busy}
              onPress={() => void pickAccount({ sender: sender.sender, name: sender.name })}
            />
            <OptionRow icon="slash" title="Ignore this sender" meta="Its messages won't become entries" disabled={busy} onPress={() => run(() => ignoreSender(sender.sender))} />
          </>
        )}
      </Sheet>

      <Sheet visible={!!pattern} onClose={close} title={pattern ? `${pattern.widens ? 'Update' : 'New'} pattern: ${pattern.category}` : undefined}>
        {pattern && <PatternChoices proposal={pattern} close={close} />}
      </Sheet>

      <Sheet visible={!!pause} onClose={close} title={pause ? `${pause.category} pattern` : undefined}>
        {pause && (
          <>
            <Text style={styles.body}>
              You changed this pattern&apos;s category {pause.rule.misses} times and kept it {pause.rule.hits} {pause.rule.hits === 1 ? 'time' : 'times'}: {pause.text}.{' '}
              {pause.rule.autoConfirm ? 'Have it ask you first, or pause it?' : 'Pause it so it stops guessing?'} You can change this later in Rules.
            </Text>
            {pause.rule.autoConfirm && (
              <OptionRow icon="help-circle" title="Ask me first" meta="It still guesses, and matching entries wait in Review" disabled={busy} onPress={() => run(() => askFirst(pause.rule))} />
            )}
            <OptionRow icon="pause" title="Pause it" meta="Matching entries wait in Review without a guess" disabled={busy} onPress={() => run(() => pausePattern(pause.rule.id))} />
            <OptionRow
              icon="edit-2"
              title="Change it"
              meta="Adjust the amounts or hours"
              disabled={busy}
              onPress={() => {
                close();
                router.push(`/rule/${pause.rule.id}`);
              }}
            />
            <OptionRow icon="check" title="Keep it as it is" meta="Asked again only after 3 more corrections" disabled={busy} onPress={() => run(() => keepPattern(pause.rule))} />
          </>
        )}
      </Sheet>

      <Sheet visible={!!trust} onClose={close} title={trust ? `${trust.category} pattern` : undefined}>
        {trust && (
          <>
            <Text style={styles.body}>
              You kept this pattern&apos;s category {trust.rule.hits} times and changed it {trust.rule.misses} {trust.rule.misses === 1 ? 'time' : 'times'}: {trust.text}. Let it
              file matching entries by itself, without asking?
            </Text>
            <OptionRow icon="check" title="File by itself" meta="Entries waiting with its guess are confirmed too" disabled={busy} onPress={() => run(() => trustPattern(trust.rule.id))} />
            <OptionRow icon="help-circle" title="Keep asking me" meta="Asked again after 8 more kept" disabled={busy} onPress={() => run(() => keepAsking(trust.rule))} />
          </>
        )}
      </Sheet>

      <AccountPicker
        visible={picking !== null}
        title={picking ? `Messages from ${picking.name} are for` : ''}
        accounts={picking?.accounts ?? []}
        onClose={() => setPicking(null)}
        onPick={(account) => {
          const target = picking!;
          setPicking(null);
          run(() => linkSender(target.sender, account.account.id));
        }}
      />
    </View>
  );
}

/** CAT-8: a pattern learned from the user's corrections. */
function PatternChoices({ proposal, close }: { proposal: Proposal; close: () => void }) {
  const styles = useStyles();
  const [autoConfirm, setAutoConfirm] = useState(false);
  const act = (work: () => Promise<unknown>) =>
    work()
      .then(close)
      .catch((e) => Alert.alert("Couldn't save", message(e)));
  if (proposal.widens) {
    return (
      <>
        <Text style={styles.body}>
          Your {proposal.category} pattern is {proposal.widens.text}, but your recent entries fall just outside it. Widen it to {proposal.text}?
        </Text>
        <Button title="Update pattern" onPress={() => act(() => acceptWidening(proposal.rule.id))} />
        <Button title="Keep it as it is" variant="secondary" onPress={() => act(() => declinePattern(proposal.rule.id))} />
      </>
    );
  }
  return (
    <>
      <Text style={styles.body}>You categorised several entries like this the same way: {proposal.text}. Use {proposal.category} for these from now on?</Text>
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Confirm matches without asking</Text>
        <Switch value={autoConfirm} onValueChange={setAutoConfirm} />
      </View>
      <Button title="Use pattern" onPress={() => act(() => acceptPattern(proposal.rule.id, autoConfirm))} />
      <Button title="No thanks" variant="secondary" onPress={() => act(() => declinePattern(proposal.rule.id))} />
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  panel: { borderRadius: radius.lg, backgroundColor: colors.warningSurface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 12 },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: '600', color: colors.text },
  meta: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 16 },
  action: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
    overflow: 'hidden',
  },
  body: { fontSize: 14, color: colors.secondary, lineHeight: 20, marginHorizontal: 4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 4 },
  switchLabel: { fontSize: 14, color: colors.text, flex: 1 },
}));
