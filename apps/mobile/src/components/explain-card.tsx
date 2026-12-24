import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import type { LedgerTransaction } from '@money-plant/matcher';
import { Button, Card, radius, useColors, makeStyles } from './ui';
import { aiEnabled, onAiEnabledChange } from '@/lib/ai-settings';
import { SURE_AT, acceptExplanation, canExplain, explainEntry, knownExplanation, type Explanation } from '@/lib/ai-explain';
import { ownedAccountIds, type EntryFeatures } from '@/lib/categories';
import { getDb } from '@/lib/db';

/** Whether AI is on, kept up to date when the switch in Settings changes. */
export function useAiOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void aiEnabled().then((value) => live && setOn(value));
    const stop = onAiEnabledChange((value) => live && setOn(value));
    return () => {
      live = false;
      stop();
    };
  }, []);
  return on;
}

type State =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'answer'; explanation: Explanation }
  | { kind: 'none'; text: string }
  | { kind: 'dismissed' };

/**
 * AI-3 (decision 0051): "What is this?" for an entry with a cryptic payee.
 * Shown only while AI is on and only for a business payee nothing else has
 * explained. The answer is an "AI guess" until the user taps Use this; with
 * no answer the payee simply stays as written (AI-0).
 */
export function ExplainCard({ tx, askNow }: { tx: LedgerTransaction; askNow?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const [features, setFeatures] = useState<EntryFeatures | null>(null);
  const aiOn = useAiOn();
  const known = knownExplanation(tx.id);
  const [state, setState] = useState<State>(known ? { kind: 'answer', explanation: known } : { kind: 'idle' });

  useEffect(() => {
    let live = true;
    void getDb().then((db) => live && setFeatures(canExplain(tx, ownedAccountIds(db))));
    return () => {
      live = false;
    };
  }, [tx]);

  const ask = () => {
    if (!features) return;
    setState({ kind: 'asking' });
    explainEntry(tx, features).then(
      (outcome) =>
        setState(
          outcome.kind === 'answer'
            ? { kind: 'answer', explanation: outcome.explanation }
            : { kind: 'none', text: outcome.kind === 'limit' ? "You've asked AI about 50 payees today. Try again tomorrow." : 'No answer from AI right now. The payee stays as the bank wrote it.' },
        ),
      () => setState({ kind: 'none', text: 'No answer from AI right now. The payee stays as the bank wrote it.' }),
    );
  };

  // Opened from Review's "What is this?": ask straight away, once.
  const shouldAskNow = askNow && aiOn && features !== null && state.kind === 'idle';
  useEffect(() => {
    if (shouldAskNow) ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldAskNow]);

  if (!aiOn || !features || state.kind === 'dismissed') return null;

  if (state.kind === 'idle') {
    return (
      <Pressable accessibilityRole="button" onPress={ask} style={({ pressed }) => [styles.ask, pressed && styles.pressed]}>
        <Feather name="help-circle" size={16} color={colors.primary} />
        <Text style={styles.askText}>What is this?</Text>
        <Text style={styles.askHint}>Ask AI about this payee</Text>
      </Pressable>
    );
  }

  if (state.kind === 'asking') {
    return (
      <View style={styles.ask}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={styles.askHint}>Asking AI about this payee…</Text>
      </View>
    );
  }

  if (state.kind === 'none') {
    return <Text style={styles.quiet}>{state.text}</Text>;
  }

  const e = state.explanation;
  const sure = e.key !== null && e.confidence >= SURE_AT;
  const title = sure ? [e.name, e.business].filter(Boolean).join(' · ') || 'A business' : 'Not sure';
  const use = () =>
    acceptExplanation(tx, e).then(
      () => setState({ kind: 'dismissed' }),
      (error: unknown) => Alert.alert("Couldn't use it", error instanceof Error ? error.message : 'Try again.'),
    );
  return (
    <Card>
      <View style={styles.answer}>
        <Text style={styles.label}>{sure ? `AI GUESS · ${Math.round(e.confidence * 100)}% SURE` : 'AI GUESS'}</Text>
        <Text style={styles.title}>{title}</Text>
        {e.reason && <Text style={styles.reason}>{e.reason}</Text>}
        {sure && e.category && <Text style={styles.reason}>Suggests {e.category.name}</Text>}
        {sure && e.key && !e.category && <Text style={styles.reason}>You have no category for this kind of payment.</Text>}
        <View style={styles.buttons}>
          {sure && e.category && (
            <View style={styles.grow}>
              <Button title="Use this" onPress={() => void use()} />
            </View>
          )}
          <View style={styles.grow}>
            <Button title="Dismiss" variant="secondary" onPress={() => setState({ kind: 'dismissed' })} />
          </View>
        </View>
      </View>
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  ask: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 16, borderRadius: radius.lg, backgroundColor: colors.primarySurface },
  pressed: { opacity: 0.7 },
  askText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  askHint: { flex: 1, fontSize: 13, color: colors.muted, textAlign: 'right' },
  quiet: { fontSize: 13, color: colors.muted, paddingHorizontal: 4 },
  answer: { padding: 16, gap: 6 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, color: colors.muted },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  reason: { fontSize: 13, lineHeight: 19, color: colors.muted },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 8 },
  grow: { flex: 1 },
}));
