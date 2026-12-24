import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { askRange, startOfDate, type AskAnswer, type AskQuery, type DateKey } from '@money-plant/core';
import type { Asked } from '@/lib/ask-money';
import { formatDay, formatMonth, formatSummary } from './format';
import { Card, figures, makeStyles, radius, useColors } from './ui';

/**
 * HOME-2 and AI-2 (decision 0060): one box above Activity for searching and
 * asking. Typing searches the loaded entries as before; Enter or the arrow
 * asks the words as a question instead. Asking works with AI off too: the
 * phone reads simple questions itself. Filters open from the box's right end.
 */
export function SearchAskBox(props: {
  query: string;
  onQuery: (query: string) => void;
  busy: boolean;
  aiOn: boolean;
  onAsk: (question: string) => void;
  filterCount: number;
  onFilters: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  const text = props.query;
  const canAsk = text.trim().length >= 3 && !props.busy;
  const submit = () => {
    if (canAsk) props.onAsk(text.trim());
  };
  const hint = [
    canAsk ? 'Showing matches. Press Enter to ask it as a question instead.' : null,
    props.aiOn && (focused || text) ? "Words you ask may be read by AI, with your people's and accounts' names left out." : null,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <View>
      <View style={styles.box}>
        <Feather name="search" size={18} color={colors.muted} />
        <TextInput
          value={text}
          onChangeText={props.onQuery}
          placeholder="Search, or ask a question"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Search, or ask a question"
          style={styles.input}
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={submit}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={200}
          editable={!props.busy}
        />
        {props.busy ? (
          <ActivityIndicator color={colors.primary} />
        ) : text ? (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="Clear" hitSlop={8} onPress={() => props.onQuery('')}>
              <Feather name="x" size={18} color={colors.muted} />
            </Pressable>
            {canAsk && (
              <Pressable accessibilityRole="button" accessibilityLabel="Ask this as a question" hitSlop={8} onPress={submit}>
                <Feather name="arrow-right" size={18} color={colors.primary} />
              </Pressable>
            )}
          </>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.filterCount > 0 ? `Filters, ${props.filterCount} on` : 'Filters'}
          onPress={props.onFilters}
          style={[styles.filters, props.filterCount > 0 && styles.filtersOn]}
        >
          <Feather name="sliders" size={16} color={props.filterCount > 0 ? colors.onInk : colors.text} />
        </Pressable>
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const GROUP_LABEL: Record<AskQuery['groupBy'], string> = { none: '', category: 'By category', payee: 'By shop', month: 'By month', account: 'By account' };

const BY_NOTE: Record<Asked['by'], string | null> = {
  phone: null,
  ai: 'AI read your question. Check the filters above; the numbers are worked out on your phone.',
  'phone-no-answer': "AI didn't answer in time, so this uses what your phone could read.",
  'phone-limit': "You've asked AI a lot today, so this uses what your phone could read.",
  'not-about-money': 'I can only answer questions about your entries. Here is what your phone could read.',
};

const dayLabel = (key: DateKey) => formatDay(startOfDate(key).toISOString());

/** The query's parts as chips, each with what removing it changes. */
export function askChips(asked: Asked, today: DateKey): { label: string; clear: Partial<AskQuery> | null }[] {
  const q = asked.query;
  const name = (id: string) => asked.names.get(id) ?? 'Unknown';
  const { from, to } = askRange(q, today);
  const chips: { label: string; clear: Partial<AskQuery> | null }[] = [
    { label: q.from === null && q.to === null ? 'Last 12 months' : from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`, clear: q.from === null && q.to === null ? null : { from: null, to: null } },
    { label: q.flow === 'in' ? 'Money in' : 'Money out', clear: null },
  ];
  for (const id of q.categoryIds) chips.push({ label: name(id), clear: { categoryIds: q.categoryIds.filter((x) => x !== id) } });
  for (const id of q.accountIds) chips.push({ label: name(id), clear: { accountIds: q.accountIds.filter((x) => x !== id) } });
  for (const id of q.peopleIds) chips.push({ label: `With ${name(id)}`, clear: { peopleIds: q.peopleIds.filter((x) => x !== id) } });
  for (const w of q.words) chips.push({ label: `“${w}”`, clear: { words: q.words.filter((x) => x !== w) } });
  if (q.min !== null || q.max !== null) {
    const label = q.min !== null && q.max !== null ? `${formatSummary(q.min)} to ${formatSummary(q.max)}` : q.min !== null ? `${formatSummary(q.min)} or more` : `Up to ${formatSummary(q.max!)}`;
    chips.push({ label, clear: { min: null, max: null } });
  }
  if (q.groupBy !== 'none') chips.push({ label: GROUP_LABEL[q.groupBy], clear: { groupBy: 'none' } });
  return chips;
}

/** The headline: what the question asked for, worked out from the entries below. */
function headline(q: AskQuery, a: AskAnswer): { value: string; note: string } {
  const entries = `${a.count} ${a.count === 1 ? 'entry' : 'entries'}`;
  const verb = q.flow === 'in' ? 'received' : 'spent';
  switch (q.measure) {
    case 'count':
      return { value: entries, note: `${formatSummary(a.value)} ${verb} in all` };
    case 'average':
      return { value: `${formatSummary(a.average)} a month`, note: `${formatSummary(a.value)} ${verb} over ${a.months} ${a.months === 1 ? 'month' : 'months'}` };
    case 'list':
      return { value: entries, note: `${formatSummary(a.value)} ${verb}, listed below` };
    default:
      return { value: formatSummary(a.value), note: `${verb} · ${entries}` };
  }
}

const SHOWN_GROUPS = 8;

/**
 * AI-2: the answer above the Activity list. Every figure comes from the
 * entries listed under it; tapping a group narrows the list to its entries.
 * The filters used show as chips, so a wrong reading is plain to see and
 * easy to take back.
 */
export function AnswerCard(props: {
  asked: Asked;
  answer: AskAnswer;
  today: DateKey;
  focus: string | null;
  groupName: (key: string) => string;
  onFocus: (key: string | null) => void;
  onChange: (query: AskQuery) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { asked, answer, focus } = props;
  const [all, setAll] = useState(false);
  const top = headline(asked.query, answer);
  const groups = all ? answer.groups : answer.groups.slice(0, SHOWN_GROUPS);
  const note = BY_NOTE[asked.by];
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.question} numberOfLines={2}>
          {asked.question}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the answer" hitSlop={8} onPress={props.onClose}>
          <Feather name="x" size={18} color={colors.muted} />
        </Pressable>
      </View>
      <Text style={styles.value} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
        {top.value}
      </Text>
      <Text style={styles.note}>{top.note}</Text>
      {answer.unpriced > 0 && (
        <Text style={styles.note}>
          {answer.unpriced} {answer.unpriced === 1 ? 'entry' : 'entries'} in another currency left out until the exchange rate loads.
        </Text>
      )}
      {groups.length > 0 && (
        <View style={styles.groups}>
          {groups.map((g) => {
            const on = focus === g.key;
            return (
              <Pressable
                key={g.key}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${props.groupName(g.key) || 'Other'}, ${formatSummary(g.value)}, ${g.count} entries. ${on ? 'Show all entries' : 'Show these entries'}`}
                onPress={() => props.onFocus(on ? null : g.key)}
                style={[styles.group, on && styles.groupOn]}
              >
                <Text style={styles.groupName} numberOfLines={1}>
                  {asked.query.groupBy === 'month' ? formatMonth(g.key) : props.groupName(g.key) || 'Other'}
                </Text>
                <Text style={styles.groupCount}>{g.count}</Text>
                <Text style={styles.groupValue}>{formatSummary(g.value)}</Text>
              </Pressable>
            );
          })}
          {answer.groups.length > SHOWN_GROUPS && (
            <Pressable accessibilityRole="button" onPress={() => setAll(!all)} style={styles.more}>
              <Text style={styles.moreText}>{all ? 'Show fewer' : `Show ${answer.groups.length - SHOWN_GROUPS} more`}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.chips}>
        {askChips(asked, props.today).map((chip) =>
          chip.clear ? (
            <Pressable
              key={chip.label}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${chip.label}`}
              onPress={() => props.onChange({ ...asked.query, ...chip.clear })}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{chip.label}</Text>
              <Feather name="x" size={13} color={colors.primary} />
            </Pressable>
          ) : (
            <View key={chip.label} style={[styles.chip, styles.chipFixed]}>
              <Text style={[styles.chipText, styles.chipFixedText]}>{chip.label}</Text>
            </View>
          ),
        )}
      </View>
      {note && (
        <View style={styles.by}>
          <Feather name={asked.by === 'ai' ? 'cpu' : 'info'} size={13} color={colors.muted} />
          <Text style={styles.byText}>{note}</Text>
        </View>
      )}
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingLeft: 14,
    paddingRight: 6,
    marginBottom: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  filters: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  filtersOn: { backgroundColor: colors.ink },
  input: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 10 },
  hint: { fontSize: 12, color: colors.muted, marginTop: -4, marginBottom: 8, paddingHorizontal: 4 },
  card: { gap: 4, padding: 14, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  question: { flex: 1, fontSize: 13, color: colors.muted },
  value: { fontSize: 26, fontWeight: '700', color: colors.text, ...figures },
  note: { fontSize: 13, color: colors.muted },
  groups: { marginTop: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  group: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 6, borderRadius: radius.sm },
  groupOn: { backgroundColor: colors.primarySurface },
  groupName: { flex: 1, fontSize: 14, color: colors.text },
  groupCount: { fontSize: 12, color: colors.muted, ...figures },
  groupValue: { minWidth: 72, textAlign: 'right', fontSize: 14, fontWeight: '600', color: colors.text, ...figures },
  more: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 6 },
  moreText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.primarySurface },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  chipFixed: { backgroundColor: colors.subtle },
  chipFixedText: { color: colors.secondary },
  by: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 8 },
  byText: { flex: 1, fontSize: 12, color: colors.muted },
}));
