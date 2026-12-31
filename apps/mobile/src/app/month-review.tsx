import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { addMonths, paise, type EntryChange, type MonthKey, type Paise, type ReviewChanges } from '@money-plant/core';
import { BudgetSheet } from '@/components/budget-sheet';
import { formatDate, formatMonth, formatHome as rupees } from '@/components/format';
import { reviewRoundingText } from '@/components/budget-sheet';
import { CategoryIcon } from '@/components/category-icon';
import { LeakNote } from '@/components/leak-notes';
import { loadLeaks, type LeakData } from '@/lib/leaks';
import { monthLeaks } from '@money-plant/core';
import { Card, ProgressBar, SectionTitle, radius, useColors, makeStyles, MoneyCard } from '@/components/ui';
import { behindLine, listGoals, type GoalView } from '@/lib/goals';
import { reviewStep, type ReviewStep } from '@/lib/checkup';
import { STEP_GOALS, checkupMoney, moveText } from '@/lib/checkup-words';
import { aiReviewFor, type AiReview } from '@/lib/ai-review';
import { aiEnabled } from '@/lib/ai-settings';
import { requestNotificationPermission } from '@/lib/notifications';
import { acceptSuggestion, ignoreSuggestion, lastMonth, monthReview, scheduleMonthReview, suggestionStartsFrom, unignoreSuggestion, type BudgetMaking, type MonthReview, type ReviewOverspend, type ReviewSuggestion } from '@/lib/review';
import { answerCarries, coverFromReview, coverNames, currentMonth, previewOverspend, spreadText, type CarryChoice, type CoverOption } from '@/lib/budgets';
import { CoverSheet } from '@/components/cover-sheet';
import { closeMonth, closedAt, lookAtReview, markSeen, reopenMonth, reviewOpenEarly } from '@/lib/review-window';
import { useLedger } from '@/lib/use-ledger';

const monthName = (month: MonthKey) => formatMonth(month).split(' ')[0]!;
const budgetHref = (id: string, month: MonthKey) => `/budget/${id}?month=${month}` as const;

/**
 * BUD-4: the month review. What was spent against the total budget, what
 * went over and why, what is still uncategorised, and budget changes to
 * accept, edit or ignore. With AI on, a write-up from the hosted AI runner
 * sits above the numbers (decisions 0012, 0044 and 0047).
 */
export default function MonthReviewScreen() {
  const colors = useColors();
  const styles = useStyles();
  const params = useLocalSearchParams<{ month?: string }>();
  const [month, setMonth] = useState<MonthKey>(params.month ?? lastMonth());
  const { data: loaded, reload } = useLedger(
    async () => ({ review: await monthReview(month), closed: await closedAt(month), aiOn: await aiEnabled() }),
    null as { review: MonthReview; closed: string | null; aiOn: boolean } | null,
  );
  const data = loaded?.review ?? null;
  const [editing, setEditing] = useState<ReviewSuggestion | null>(null);
  useEffect(() => {
    reload();
  }, [month, reload]);
  const ai = useAiReview(data && data.month === month ? data : null);
  const changes = useChangesSinceLastLook(data && data.month === month ? data : null);

  // Decisions 0043, 0066: this month's review can be opened on its last day.
  const latest = month >= (reviewOpenEarly(currentMonth()) ? currentMonth() : lastMonth());
  const early = reviewOpenEarly(month);
  return (
    <>
      <Stack.Screen options={{ title: `${monthName(month)} review` }} />
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.months}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth(addMonths(month, -1))} style={styles.arrow}>
            <Feather name="chevron-left" size={22} color={colors.text} />
          </Pressable>
          <Text style={styles.month}>{formatMonth(month)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            hitSlop={8}
            disabled={latest}
            onPress={() => setMonth(addMonths(month, 1))}
            style={[styles.arrow, latest && styles.disabled]}
          >
            <Feather name="chevron-right" size={22} color={colors.text} />
          </Pressable>
        </View>
        {data && data.month === month && early && <EarlyNote month={month} closed={loaded!.closed} />}
        {data && data.month === month && early && !loaded!.closed && loaded!.aiOn && data.spent + data.income !== 0 && (
          <View style={styles.aiWaiting}>
            <Text style={styles.meta}>
              The AI write-up is written once {monthName(month)} is closed: at midnight, or now if you tap "I'm done with {monthName(month)}" below.
            </Text>
          </View>
        )}
        {data && data.month === month && changes && <SinceCard review={data} changes={changes} aiOn={loaded!.aiOn} />}
        {data && data.month === month && <Body review={data} ai={ai} changes={changes} onEdit={setEditing} onIgnored={reload} />}
        {data && data.month === month && early && !loaded!.closed && <CloseButton month={month} />}
      </ScrollView>
      <BudgetSheet
        visible={editing !== null}
        title={`Budget for ${editing?.category.name ?? ''}`}
        note={`Applies to every month from ${monthName(suggestionStartsFrom(month))}. You can change one month from the category.`}
        value={editing?.suggested ?? null}
        onSave={async (limit) => {
          const target = editing!;
          setEditing(null);
          if (limit === null) return;
          await acceptSuggestion(target.categoryId, limit, month);
          await requestNotificationPermission();
        }}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

/**
 * Decision 0066: what changed since the user last opened this month's
 * review, worked out once per visit. Later reloads in the same visit only
 * save what is shown, so the marks stay until the next visit.
 */
function useChangesSinceLastLook(review: MonthReview | null): ReviewChanges | null {
  const [changes, setChanges] = useState<{ month: MonthKey; value: ReviewChanges | null } | null>(null);
  const looked = useRef<{ month: MonthKey; done: Promise<unknown> } | null>(null);
  useEffect(() => {
    if (!review) return;
    const now = { ...review.seen, at: new Date().toISOString() };
    const month = review.month;
    if (looked.current?.month !== month) {
      const done = lookAtReview(month, now)
        .then((value) => setChanges({ month, value }))
        .catch(() => {});
      looked.current = { month, done };
    } else {
      void looked.current.done.then(() => markSeen(month, now)).catch(() => {});
    }
  }, [review]);
  return review && changes?.month === review.month ? changes.value : null;
}

/** How a carry answer reads: "₹1,200 carried", "₹540 taken off" or "left as it was". */
function carryWords(amount: number | null): string {
  if (amount === null || amount === 0) return 'left as it was';
  return amount > 0 ? `${rupees(paise(amount))} carried` : `${rupees(paise(-amount))} taken off`;
}

function shortWhen(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** The most lines the card lists before "and N more". */
const SINCE_LINES = 6;

/** Decision 0066 (H1): what changed since the user last opened this review, at the top. */
function SinceCard({ review, changes, aiOn }: { review: MonthReview; changes: ReviewChanges; aiOn: boolean }) {
  const styles = useStyles();
  const name = (id: string) => review.names[id] ?? 'another category';
  const place = (e: { place: string }) => e.place || 'An entry';
  const entryLine = (e: EntryChange): { text: string; right: string; id: string | null } => {
    switch (e.kind) {
      case 'new':
        return { text: `New: ${place(e.now)}${e.now.occurredAt ? `, ${shortWhen(e.now.occurredAt)}` : ''}`, right: rupees(paise(e.now.amount)), id: e.id };
      case 'amount':
        return { text: `Changed: ${place(e.now)}`, right: `${rupees(paise(e.was.amount))} → ${rupees(paise(e.now.amount))}`, id: e.id };
      case 'moved':
        return { text: `Moved: ${place(e.now)}, ${name(e.was.categoryId)} → ${name(e.now.categoryId)}`, right: rupees(paise(e.now.amount)), id: e.id };
      case 'removed':
        return { text: `Removed: ${place(e.was)}`, right: rupees(paise(e.was.amount)), id: null };
    }
  };
  const lines = [
    ...changes.entries.map(entryLine),
    ...Object.entries(changes.carries).map(([id, c]) => ({ text: `${name(id)}: ${carryWords(c.was)} → ${carryWords(c.now)}`, right: '', id: null })),
  ];
  if (lines.length === 0 && changes.spent) lines.push({ text: 'Spending', right: `${rupees(paise(changes.spent.was))} → ${rupees(paise(changes.spent.now))}`, id: null });
  if (lines.length === 0 && changes.income) lines.push({ text: 'Money in', right: `${rupees(paise(changes.income.was))} → ${rupees(paise(changes.income.now))}`, id: null });
  const shown = lines.slice(0, SINCE_LINES);
  const more = lines.length - shown.length;
  const aiLine = aiOn && review.month < currentMonth() && (changes.spent || changes.entries.length > 0);
  return (
    <View style={styles.since} accessibilityLabel="Changes since you last looked">
      <Text style={styles.sinceTitle}>Since you last looked · {shortWhen(changes.since)}</Text>
      {shown.map((line, i) => {
        const body = (
          <>
            <Text style={[styles.sinceText, styles.grow]}>{line.text}</Text>
            {line.right !== '' && <Text style={styles.sinceAmount}>{line.right}</Text>}
          </>
        );
        return line.id ? (
          <Pressable key={i} accessibilityRole="button" onPress={() => router.push(`/transaction/${line.id}`)} style={({ pressed }) => [styles.sinceRow, pressed && styles.pressed]}>
            {body}
          </Pressable>
        ) : (
          <View key={i} style={styles.sinceRow}>
            {body}
          </View>
        );
      })}
      {more > 0 && <Text style={styles.sinceText}>and {more} more {more === 1 ? 'change' : 'changes'}</Text>}
      {aiLine && <Text style={styles.sinceText}>The AI write-up below is written again with the new numbers.</Text>}
    </View>
  );
}

/** Decision 0066: the "Updated" tag and what it was, on a card that changed since the last visit. */
function UpdatedLine({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.updatedRow}>
      <Text style={styles.updatedTag}>Updated</Text>
      <Text style={[styles.updatedText, styles.grow]}>{text}</Text>
    </View>
  );
}

/** Decision 0066: the line under a budget's card that changed: its carry first, else its spending. */
function updatedFor(changes: ReviewChanges | null, categoryId: string): string | null {
  if (!changes) return null;
  const carry = changes.carries[categoryId];
  if (carry) return `Was ${carryWords(carry.was)}`;
  const spent = changes.categories[categoryId];
  return spent ? `Spent was ${rupees(paise(spent.was))}` : null;
}

/** How often the screen looks again while the write-up is being written. */
const AI_POLL_MS = 15_000;

/** The AI write-up for the review on screen, checked again while the screen is open and it is still being written. */
function useAiReview(review: MonthReview | null): AiReview {
  const [ai, setAi] = useState<AiReview>({ status: 'off' });
  useFocusEffect(
    useCallback(() => {
      if (!review) return;
      let live = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const look = () =>
        aiReviewFor(review)
          .catch((): AiReview => ({ status: 'off' }))
          .then((next) => {
            if (!live) return;
            setAi(next);
            if (next.status === 'waiting') timer = setTimeout(look, AI_POLL_MS);
          });
      setAi({ status: 'off' });
      void look();
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }, [review]),
  );
  return ai;
}

function Body({ review, ai, changes, onEdit, onIgnored }: { review: MonthReview; ai: AiReview; changes: ReviewChanges | null; onEdit: (s: ReviewSuggestion) => void; onIgnored: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const { month } = review;
  const empty = review.spent === 0 && review.income === 0;
  if (empty) return <Text style={styles.meta}>Nothing was recorded in {formatMonth(month)}.</Text>;
  const carried = new Set(review.carries.map((c) => c.category.id));
  const loose = review.overspends.filter((o) => !carried.has(o.categoryId));
  const done = review.carries.filter((c) => c.answer !== null).length;
  return (
    <>
      <Headline review={review} changes={changes} />

      {review.carries.length > 0 && (
        <CarrySection review={review} done={done} changes={changes} cause={(name) => causeFor(ai, name)} onChanged={onIgnored} />
      )}

      {loose.length > 0 && (
        <>
          <SectionTitle>What went over</SectionTitle>
          {loose.map((o) => (
            <OverspendCard key={o.categoryId} overspend={o} month={month} making={review.limits[o.categoryId]} cause={causeFor(ai, o.category.name)} updated={updatedFor(changes, o.categoryId)} />
          ))}
        </>
      )}
      {review.overspends.length === 0 && (
        <>
          <SectionTitle>Where it went</SectionTitle>
          {review.budget !== null && <Text style={styles.meta}>Every budget stayed within its limit.</Text>}
          {review.biggest.map(({ category, spent }) => (
            <Pressable
              key={category.id}
              accessibilityRole="button"
              onPress={() => router.push(budgetHref(category.id, month))}
              style={({ pressed }) => [styles.card, styles.row, pressed && styles.pressed]}
            >
              <CategoryIcon category={category} />
              <Text style={[styles.name, styles.grow]} numberOfLines={1}>
                {category.name}
              </Text>
              <Text style={styles.amount}>{rupees(spent)}</Text>
            </Pressable>
          ))}
        </>
      )}

      {review.stillComingOff.length > 0 && <StillComingOff review={review} />}

      <HabitTiles review={review} />
      <AiWriteUp ai={ai} next={monthName(addMonths(month, 1))} />

      <MonthLeaks month={month} />

      {review.uncategorised && (
        <>
          <SectionTitle>Not sorted yet</SectionTitle>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(budgetHref(review.uncategorised!.category.id, month))}
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            <View style={styles.row}>
              <Feather name="help-circle" size={20} color={colors.warning} />
              <Text style={[styles.name, styles.grow]}>
                {review.uncategorised.count} {review.uncategorised.count === 1 ? 'entry' : 'entries'} without a category
              </Text>
              <Text style={styles.amount}>{rupees(review.uncategorised.amount)}</Text>
            </View>
            <Text style={styles.meta}>
              They count as spending outside your budgets. Pick their categories so this review, and your budgets, show where the money went.
            </Text>
          </Pressable>
        </>
      )}

      <GoalsBehind />
      {review.month < currentMonth() && <CheckupLine month={review.month} />}

      {review.suggestions.length > 0 && (
        <>
          <SectionTitle>Suggested budgets</SectionTitle>
          <Text style={styles.meta}>
            From what you spent in {monthName(addMonths(month, -2))}, {monthName(addMonths(month, -1))} and {monthName(month)}. Typical is your middle month, to the nearest {reviewRoundingText()}.
          </Text>
          {review.suggestions.map((s) => (
            <SuggestionCard key={s.categoryId} suggestion={s} month={month} onEdit={(amount) => onEdit({ ...s, suggested: amount })} onIgnored={onIgnored} />
          ))}
        </>
      )}

      {review.ignored.length > 0 && <IgnoredSection ignored={review.ignored} onChanged={onIgnored} />}

      {review.moved.length > 0 && (
        <Text style={styles.meta}>
          Not counted as spending: {review.moved.map((m) => `${m.category.name} ${rupees(m.amount)}`).join(', ')}.
        </Text>
      )}
    </>
  );
}

/** Decisions 0043, 0066: says the month is still open on its last day, or when the user closed it, with Reopen. */
function EarlyNote({ month, closed }: { month: MonthKey; closed: string | null }) {
  const styles = useStyles();
  const name = monthName(month);
  if (!closed) {
    return (
      <View style={[styles.note, styles.noteOpen]}>
        <Text style={styles.noteOpenText}>
          <Text style={styles.bold}>Last day of {name}.</Text> Close it whenever your month feels over. Anything that comes in later still updates this review, and you'll see what changed.
        </Text>
      </View>
    );
  }
  const time = new Date(closed).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <View style={[styles.note, styles.noteClosed, styles.row]}>
      <Text style={[styles.noteClosedText, styles.grow]}>
        <Text style={styles.bold}>You closed {name} at {time}.</Text> If anything else comes in for {name}, this review and your carries and covers update by themselves, and the changes are marked next time.
      </Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void reopenMonth(month).then(scheduleMonthReview).catch(() => {})}>
        <Text style={styles.link}>Reopen</Text>
      </Pressable>
    </View>
  );
}

/** Decision 0043: "I'm done with November" closes the month before midnight, and its AI write-up is asked for now. */
function CloseButton({ month }: { month: MonthKey }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const name = monthName(month);
  return (
    <View style={styles.close}>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void closeMonth(month)
            .then(scheduleMonthReview)
            .catch(() => {})
            .finally(() => setBusy(false));
        }}
        style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
      >
        <Text style={styles.closeText}>{busy ? 'Closing…' : `I'm done with ${name}`}</Text>
      </Pressable>
      <Text style={[styles.meta, styles.centre]}>Closes {name} now, and its write-up is written now if AI is on. Not ready? Leave it: {name} closes by itself at midnight.</Text>
    </View>
  );
}

function causeFor(ai: AiReview, category: string): string | null {
  return ai.status === 'done' ? (ai.writeUp.causes.find((c) => c.category === category)?.text ?? null) : null;
}

/** Decision 0044: the month's habits as tiles, worked out on the phone, shown with or without the AI. */
function HabitTiles({ review }: { review: MonthReview }) {
  const styles = useStyles();
  const h = review.habits;
  if (h.entries === 0) return null;
  const tiles: { label: string; value: string; note: string; tone?: 'warn' | 'good' }[] = [];
  if (h.weekendDaily > 0) {
    tiles.push({
      label: 'Weekend day',
      value: rupees(h.weekendDaily),
      note: h.weekendTimes !== null ? `${h.weekendTimes}× a weekday` : `${rupees(h.weekdayDaily)} on weekdays`,
      tone: h.weekendTimes !== null && h.weekendTimes >= 1.3 ? 'warn' : undefined,
    });
  }
  if (h.small.count > 0) tiles.push({ label: `Under ${rupees(h.small.under)}`, value: `${h.small.count} ${h.small.count === 1 ? 'payment' : 'payments'}`, note: `${rupees(h.small.amount)} · ${h.small.percent}%` });
  if (h.lateNight.count > 0) tiles.push({ label: 'After 10 pm', value: rupees(h.lateNight.amount), note: `${h.lateNight.count} ${h.lateNight.count === 1 ? 'payment' : 'payments'}` });
  tiles.push({ label: 'No-spend days', value: String(h.noSpendDays), note: `of ${h.daysCounted} days`, tone: h.noSpendDays > 0 ? 'good' : undefined });
  const top = h.topPlaces[0];
  if (top) tiles.push({ label: 'Top place', value: top.place, note: `${top.count}× · ${rupees(top.amount)}` });
  if (h.busiestDay) {
    const [, m, d] = h.busiestDay.date.split('-');
    tiles.push({ label: 'Busiest day', value: rupees(h.busiestDay.amount), note: `${Number(d)} ${formatMonth(`${h.busiestDay.date.slice(0, 4)}-${m}`).slice(0, 3)}` });
  }
  return (
    <>
      <SectionTitle>Your habits</SectionTitle>
      <View style={styles.tiles}>
        {tiles.slice(0, 6).map((t) => (
          <View key={t.label} style={styles.tile}>
            <Text style={styles.tileLabel} numberOfLines={1}>
              {t.label}
            </Text>
            <Text style={styles.tileValue} numberOfLines={1}>
              {t.value}
            </Text>
            <Text style={[styles.tileNote, t.tone === 'warn' && styles.toneWarn, t.tone === 'good' && styles.toneGood]} numberOfLines={1}>
              {t.note}
            </Text>
          </View>
        ))}
      </View>
    </>
  );
}

/** Decisions 0012 and 0044: the AI's words around the month's numbers; every figure in them was checked against the facts. */
function AiWriteUp({ ai, next }: { ai: AiReview; next: string }) {
  const colors = useColors();
  const styles = useStyles();
  if (ai.status === 'off') return null;
  const w = ai.status === 'done' ? ai.writeUp : null;
  return (
    <View style={styles.ai}>
      <View style={styles.aiLabel}>
        <Feather name="cpu" size={13} color={colors.muted} />
        <Text style={styles.aiLabelText}>AI write-up</Text>
      </View>
      {w && <Text style={styles.aiText}>{w.summary}</Text>}
      {w && w.habits && w.habits.length > 0 && (
        <View style={styles.aiSection}>
          <Text style={styles.aiHeading}>Your habits</Text>
          {w.habits.map((h) => (
            <Text key={h.title} style={styles.aiItem}>
              <Text style={styles.bold}>{h.title}.</Text> {h.text}
            </Text>
          ))}
        </View>
      )}
      {w && w.wentWell && w.wentWell.length > 0 && (
        <View style={styles.aiSection}>
          <Text style={styles.aiHeading}>What went well</Text>
          {w.wentWell.map((t) => (
            <Text key={t} style={styles.aiItem}>
              {t}
            </Text>
          ))}
        </View>
      )}
      {w && w.tryNext && w.tryNext.length > 0 && (
        <View style={[styles.aiSection, styles.tryNext]}>
          <Text style={[styles.aiHeading, styles.tryNextHeading]}>Try in {next}</Text>
          {w.tryNext.map((t) => (
            <Text key={t} style={styles.aiItem}>
              {t}
            </Text>
          ))}
        </View>
      )}
      {ai.status === 'waiting' && (
        <Text style={styles.meta}>Being written. It usually takes a minute, longer when the AI service is busy. The numbers below are already final.</Text>
      )}
      {ai.status === 'failed' && <Text style={styles.meta}>The AI couldn't write this month's review. The numbers below are complete.</Text>}
    </View>
  );
}

function Headline({ review, changes }: { review: MonthReview; changes: ReviewChanges | null }) {
  const colors = useColors();
  const styles = useStyles();
  const kept = review.income - review.spent;
  const status = review.budget === null ? 'ok' : review.inBudgets > review.budget ? 'over' : 'ok';
  return (
    <MoneyCard>
      <Text style={styles.heroMuted}>{review.budget === null ? 'You spent' : 'Spent in your budgets'}</Text>
      <View style={styles.big}>
        <Text style={[styles.bigAmount, status === 'over' && { color: colors.heroDanger }]}>{rupees(review.budget === null ? review.spent : review.inBudgets)}</Text>
        {review.budget !== null && <Text style={styles.heroMuted}>of {rupees(review.budget)}</Text>}
      </View>
      {review.budget !== null && <ProgressBar value={review.inBudgets / review.budget} status={status} onHero />}
      {review.budget !== null && (
        <Text style={styles.heroNote}>
          {review.inBudgets > review.budget
            ? `${rupees(review.inBudgets - review.budget)} over your total budget.`
            : `${rupees(review.budget - review.inBudgets)} under your total budget.`}
          {review.outside > 0 ? ` Another ${rupees(review.outside)} went outside your budgets.` : ''}
          {carryLine(review)}
        </Text>
      )}
      {changes?.spent && (
        <Text style={styles.heroNote}>
          <Text style={styles.bold}>Updated.</Text> Spending was {rupees(paise(changes.spent.was))}, now {rupees(paise(changes.spent.now))}.
        </Text>
      )}
      <View style={styles.stats}>
        <Stat label="Money in" amount={review.income} />
        <Stat label="Spent" amount={review.spent} />
        <Stat label={kept >= 0 ? 'Kept' : 'Spent more than came in'} amount={Math.abs(kept) as Paise} tone={kept >= 0 ? 'good' : 'bad'} />
      </View>
    </MoneyCard>
  );
}

/** BUD-5: how carries changed the month's total budget, for the money card; empty when they didn't. */
function carryLine(review: MonthReview): string {
  const all = Object.values(review.limits);
  const taken = all.reduce((sum, m) => sum + (m.takenOff ?? 0), 0);
  const carried = all.reduce((sum, m) => sum + (m.carriedIn ?? 0), 0);
  const parts: string[] = [];
  if (carried > 0) parts.push(`${rupees(paise(carried))} carried in from ${monthName(addMonths(review.month, -1))}`);
  if (taken > 0) parts.push(`${rupees(paise(taken))} taken off for earlier overspends`);
  return parts.length > 0 ? ` The total includes ${parts.join(' and ')}.` : '';
}

function Stat({ label, amount, tone }: { label: string; amount: Paise; tone?: 'good' | 'bad' }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel} numberOfLines={2}>
        {label}
      </Text>
      <Text style={[styles.statAmount, tone === 'good' && { color: colors.heroAccent }, tone === 'bad' && { color: colors.heroDanger }]}>{rupees(amount)}</Text>
    </View>
  );
}

function OverspendCard({ overspend: o, month, making, cause, updated }: { overspend: ReviewOverspend; month: MonthKey; making: BudgetMaking | undefined; cause: string | null; updated: string | null }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" onPress={() => router.push(budgetHref(o.categoryId, month))} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <CategoryIcon category={o.category} />
        <View style={styles.grow}>
          <Text style={styles.name} numberOfLines={1}>
            {o.category.name}
          </Text>
          <Text style={styles.meta}>
            {rupees(o.spent)} of {rupees(o.limit)}
            {o.average > 0 ? ` · usually ${rupees(o.average)}` : ''}
          </Text>
        </View>
        <Text style={styles.over}>{rupees(o.over)} over</Text>
      </Pressable>
      {updated && <UpdatedLine text={updated} />}
      <Making making={making} month={month} limit={o.limit} />
      {cause && (
        <View style={styles.cause}>
          <Feather name="cpu" size={12} color={colors.muted} style={styles.causeIcon} />
          <Text style={styles.causeText}>{cause}</Text>
        </View>
      )}
      {o.payees.map((p) => (
        <View key={p.merchant} style={styles.line}>
          <Text style={styles.lineText} numberOfLines={1}>
            {p.merchant} · {p.count}×
          </Text>
          <Text style={styles.lineAmount}>{rupees(p.amount)}</Text>
        </View>
      ))}
      {o.largest.length > 0 && <Text style={styles.subhead}>Largest entries</Text>}
      {o.largest.map((item) => (
        <Pressable
          key={item.transactionId}
          accessibilityRole="button"
          onPress={() => router.push(`/transaction/${item.transactionId}`)}
          style={({ pressed }) => [styles.line, pressed && styles.pressed]}
        >
          <Text style={styles.lineText} numberOfLines={1}>
            {item.counterparty ?? 'Unknown'} · {formatDate(item.occurredAt)}
          </Text>
          <Text style={styles.lineAmount}>{rupees(item.amount)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function reason(s: ReviewSuggestion): string {
  const overIn = s.current === null ? 0 : s.months.filter((m) => m > s.current!).length;
  if (s.kind === 'raise') return `Over ${rupees(s.current!)} in ${overIn === 3 ? 'all 3' : `${overIn} of the last 3`} months`;
  if (s.kind === 'lower') return `Under ${rupees(Math.round(s.current! * 0.75))} in each of the last 3 months`;
  return `No budget yet · about ${rupees(s.suggested)} a month`;
}

type Level = 'lean' | 'typical' | 'roomy';

/** Decision 0044: a suggested budget with the 3 months behind it and Lean, Typical and Roomy amounts to pick from. */
function SuggestionCard({ suggestion: s, month, onEdit, onIgnored }: { suggestion: ReviewSuggestion; month: MonthKey; onEdit: (amount: Paise) => void; onIgnored: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState<Level>('typical');
  const amounts: Record<Level, Paise> = { lean: s.lean, typical: s.suggested, roomy: s.roomy };
  const levels = (['lean', 'typical', 'roomy'] as const).filter((l) => l === 'typical' || amounts[l] !== s.suggested);
  const picked = amounts[level];
  const top = Math.max(...s.months, s.current ?? 0, 1);
  const names = [-2, -1, 0].map((n) => monthName(addMonths(month, n)).slice(0, 3));
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <CategoryIcon category={s.category} />
        <View style={styles.grow}>
          <Text style={styles.name} numberOfLines={1}>
            {s.category.name}
          </Text>
          <Text style={styles.meta}>{reason(s)}</Text>
        </View>
        {s.current !== null && (
          <Text style={styles.amount}>
            <Text style={styles.of}>{rupees(s.current)} → </Text>
            {rupees(picked)}
          </Text>
        )}
      </View>
      <View style={styles.bars} accessible accessibilityLabel={s.months.map((m, i) => `${names[i]} ${rupees(m)}`).join(', ')}>
        {s.current !== null && <View style={[styles.budgetLine, { bottom: 18 + (s.current / top) * BAR_HEIGHT }]} />}
        {s.months.map((m, i) => (
          <View key={names[i]} style={styles.barColumn}>
            <Text style={styles.barAmount} numberOfLines={1}>
              {rupees(m)}
            </Text>
            <View
              style={[
                styles.bar,
                { height: Math.max(2, (m / top) * BAR_HEIGHT), backgroundColor: s.current !== null && m > s.current ? colors.warning : colors.primary },
              ]}
            />
            <Text style={styles.barMonth}>{names[i]}</Text>
          </View>
        ))}
      </View>
      {levels.length > 1 && (
        <View style={styles.levels} accessibilityRole="radiogroup">
          {levels.map((l) => (
            <Pressable
              key={l}
              accessibilityRole="radio"
              accessibilityState={{ selected: level === l }}
              onPress={() => setLevel(l)}
              style={[styles.level, level === l && styles.levelOn]}
            >
              <Text style={[styles.levelLabel, level === l && styles.levelLabelOn]}>{l === 'lean' ? 'Lean' : l === 'typical' ? 'Typical' : 'Roomy'}</Text>
              <Text style={styles.levelAmount}>{rupees(amounts[l])}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {s.oneOffs.length > 0 && (
        <Text style={styles.oneOff}>
          Left out {s.oneOffs.length === 1 ? 'a one-off' : 'one-offs'}: {s.oneOffs.map((o) => `${o.place || 'Unknown'} ${rupees(o.amount)} on ${formatDate(o.occurredAt)}`).join(', ')}.
        </Text>
      )}
      <View style={[styles.choices, styles.flush]}>
        <Choice
          label={busy ? 'Saving…' : s.current === null ? `Start at ${rupees(picked)}` : `Set ${rupees(picked)}`}
          primary
          onPress={async () => {
            setBusy(true);
            await acceptSuggestion(s.categoryId, picked, month);
            await requestNotificationPermission();
          }}
        />
        <Choice label="Other amount" onPress={() => onEdit(picked)} />
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void ignoreSuggestion(s, month).then(onIgnored)} style={styles.ignore}>
          <Text style={styles.ignoreText}>Ignore</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Decision 0044: ignored suggestions stay in the review, folded under Ignored, with Bring back. */
function IgnoredSection({ ignored, onChanged }: { ignored: ReviewSuggestion[]; onChanged: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.ignoredHead}>
        <Text style={[styles.name, styles.grow]}>Ignored</Text>
        <View style={styles.countPill}>
          <Text style={styles.countText}>{ignored.length}</Text>
        </View>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open && (
        <View style={[styles.card, styles.ignoredCard]}>
          {ignored.map((s, i) => (
            <View key={s.categoryId} style={[styles.row, styles.ignoredRow, i > 0 && styles.divided]}>
              <CategoryIcon category={s.category} />
              <View style={styles.grow}>
                <Text style={[styles.name, styles.dim]} numberOfLines={1}>
                  {s.category.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {s.current === null ? `New budget ${rupees(s.suggested)}` : `${rupees(s.current)} → ${rupees(s.suggested)}`}
                </Text>
              </View>
              <Choice label="Bring back" onPress={() => void unignoreSuggestion(s.categoryId).then(onChanged)} />
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const BAR_HEIGHT = 56;

/**
 * BUD-5 (decisions 0034, 0055): budget by budget, how each one's month went
 * and what happens to its leftover or overspend next month. Asked per
 * category while the new month is open; "Carry all" answers every open one.
 */
function CarrySection({ review, done, changes, cause, onChanged }: { review: MonthReview; done: number; changes: ReviewChanges | null; cause: (name: string) => string | null; onChanged: () => void }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [covering, setCovering] = useState<CoverOption | null>(null);
  const { carries, month } = review;
  const open = carries.filter((c) => c.answer === null);
  const into = monthName(addMonths(month, 1));
  const run = async (work: Promise<void>) => {
    setBusy(true);
    try {
      await work;
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  // Overspends first, largest first, then leftovers.
  const ordered = [...carries].sort((a, b) => a.amount - b.amount);
  return (
    <>
      <SectionTitle>{`Decide for ${into} · ${done} of ${carries.length} done`}</SectionTitle>
      <Text style={styles.meta}>
        Until {into} ends, each amount follows {monthName(month)}'s numbers, so a late entry updates it.
      </Text>
      {open.length > 1 && (
        <View style={styles.carryAll}>
          <Choice label={busy ? 'Saving…' : `Carry all ${open.length}`} primary onPress={() => !busy && void run(answerCarries(open))} />
        </View>
      )}
      {ordered.map((c) => {
        const over = review.overspends.find((o) => o.categoryId === c.category.id) ?? null;
        return (
          <CarryCard
            key={c.category.id}
            choice={c}
            month={month}
            making={review.limits[c.category.id]}
            over={over}
            cause={over ? cause(c.category.name) : null}
            updated={updatedFor(changes, c.category.id)}
            busy={busy}
            onAnswer={(leave, spread) => run(answerCarries([c], leave, spread))}
            onCover={() => setCovering(c.cover)}
          />
        );
      })}
      <CoverSheet option={covering} onClose={() => setCovering(null)} onCover={(option, cut) => void run(coverFromReview(option, cut))} />
    </>
  );
}

/** BUD-5 (decision 0055): how a month's budget came about, when carries changed it. */
function Making({ making, month, limit }: { making: BudgetMaking | undefined; month: MonthKey; limit: Paise }) {
  const styles = useStyles();
  if (!making || (making.carriedIn === null && making.takenOff === null)) return null;
  const name = monthName(month);
  const forWhat =
    making.takenFor.length === 1 ? `${monthName(making.takenFor[0]!)}'s overspend` : making.takenFor.length > 1 ? 'earlier overspends' : 'an earlier overspend';
  return (
    <View style={styles.making}>
      <View style={styles.makingRow}>
        <Text style={styles.makingText}>Set for {name}</Text>
        <Text style={styles.makingAmount}>{rupees(making.set)}</Text>
      </View>
      {making.carriedIn !== null && (
        <View style={styles.makingRow}>
          <Text style={styles.makingText}>Carried from {monthName(addMonths(month, -1))}</Text>
          <Text style={[styles.makingAmount, styles.toneGood]}>+ {rupees(making.carriedIn)}</Text>
        </View>
      )}
      {making.takenOff !== null && (
        <View style={styles.makingRow}>
          <Text style={styles.makingText}>Off for {forWhat}</Text>
          <Text style={[styles.makingAmount, styles.toneWarn]}>− {rupees(making.takenOff)}</Text>
        </View>
      )}
      <View style={[styles.makingRow, styles.makingTotal]}>
        <Text style={[styles.makingText, styles.makingStrong]}>{name}'s budget</Text>
        <Text style={[styles.makingAmount, styles.makingStrong]}>{rupees(limit)}</Text>
      </View>
    </View>
  );
}

/** BUD-5: earlier overspends that keep coming off after this month, and any waiting for a budget to come off. */
function StillComingOff({ review }: { review: MonthReview }) {
  const styles = useStyles();
  return (
    <>
      <SectionTitle>Still coming off</SectionTitle>
      <View style={styles.card}>
        {review.stillComingOff.map((d, i) => (
          <Pressable
            key={`${d.category.id}:${d.from}`}
            accessibilityRole="button"
            onPress={() => router.push(budgetHref(d.category.id, addMonths(review.month, 1)))}
            style={({ pressed }) => [styles.row, i > 0 && styles.dividedRow, pressed && styles.pressed]}
          >
            <View style={styles.grow}>
              <Text style={styles.name} numberOfLines={1}>
                {d.category.name}
              </Text>
              <Text style={styles.meta}>
                {d.waiting
                  ? `${monthName(d.from)}'s overspend is waiting: ${d.category.name} has no budget to take it from. Set one, or stop it on its page.`
                  : `${monthName(d.from)}'s overspend${d.clearsBy ? `, cleared by ${monthName(d.clearsBy)}` : ''}`}
              </Text>
            </View>
            <Text style={styles.amount}>{rupees(d.left)}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

/** Equal parts an overspend can be spread over, on the card (decision 0044); an answer with another count is shown too. */
const CARD_SPREADS = [2, 3, 6];

interface CarryOption {
  key: string;
  label: string;
  note: string;
  run: () => void;
  selected: boolean;
}

/** What taking it off would leave in each month, at most 3 named, while the overspend lasts; older overspends come off first. */
function previewText(choice: CarryChoice, spread: number | null): string {
  const months = previewOverspend(choice, spread);
  const named = months.filter((m) => m.budget !== null);
  if (named.length === 0 || named.every((m) => m.taken === 0)) return 'No budget to take it from yet';
  const parts = named.slice(0, 3).map((m) => `${monthName(m.month)} ${rupees(m.budget!)}`);
  const last = months.at(-1)!;
  const after = choice.ahead.find((a) => a.month > last.month)?.budget ?? null;
  const more = named.length > 3 ? ', …' : '';
  return `${parts.join(', ')}${more}${after !== null ? `, then ${rupees(after)}` : ''}`;
}

/** Older overspends still coming off the month the carry lands in, for saying why it starts below its usual budget. */
function olderNote(choice: CarryChoice): string {
  const first = choice.ahead[0]?.budget ?? null;
  return first !== null && first < choice.nextBudget ? ` (${rupees(paise(choice.nextBudget - first))} already comes off for earlier overspends)` : '';
}

/**
 * BUD-5 (decision 0044): every choice for a leftover or overspend in one
 * list, each saying what it does to the next months' budgets. A tap saves;
 * an answered card folds to one line with Change.
 */
function CarryCard(props: {
  choice: CarryChoice;
  month: MonthKey;
  making: BudgetMaking | undefined;
  over: ReviewOverspend | null;
  cause: string | null;
  updated: string | null;
  busy: boolean;
  onAnswer: (leave: boolean, spread: number | null) => void;
  onCover: () => void;
}) {
  const { choice: c, month, busy, onAnswer } = props;
  const colors = useColors();
  const styles = useStyles();
  const [changing, setChanging] = useState(false);
  const into = monthName(c.into);
  const left = c.amount > 0;
  const size = Math.abs(c.amount) as Paise;
  const asking = c.answer === null || changing;
  const answer = (leave: boolean, spread: number | null) => {
    if (busy) return;
    setChanging(false);
    onAnswer(leave, spread);
  };
  const answered = (value: 'carry' | 'leave' | number | null) =>
    c.answer !== null && (value === 'leave' ? c.answer === 0 : value === 'carry' ? c.answer !== 0 && left : c.answer !== 0 && !left && c.spread === value);
  const options: CarryOption[] = [];
  if (c.cover) {
    options.push({
      key: 'cover',
      label: `Cover from ${coverNames(c.cover)}…`,
      note:
        c.cover.total < size
          ? `${rupees(c.cover.total)} was left there in ${monthName(month)}; then choose for the other ${rupees(paise(size - c.cover.total))}`
          : `${rupees(c.cover.total)} was left there in ${monthName(month)}, enough for all of it`,
      run: () => !busy && props.onCover(),
      selected: false,
    });
  }
  if (left) {
    const start = c.ahead[0]?.budget ?? c.nextBudget;
    options.push({ key: 'carry', label: `Carry into ${into}`, note: `${into}'s ${c.category.name} becomes ${rupees(paise(start + size))}${olderNote(c)}`, run: () => answer(false, null), selected: answered('carry') });
  } else {
    options.push({ key: 'fits', label: 'Take it off as it fits', note: previewText(c, null), run: () => answer(false, null), selected: answered(null) });
    const spreads = [...new Set([...CARD_SPREADS, ...(c.spread !== null ? [c.spread] : [])])].sort((x, y) => x - y);
    for (const n of spreads) {
      const part = Math.round(size / n);
      options.push({
        key: `spread-${n}`,
        label: `Spread over ${n} months`,
        note: `About ${rupees(part)} off ${into} to ${monthName(addMonths(c.into, n - 1))}: ${previewText(c, n)}`,
        run: () => answer(false, n),
        selected: answered(n),
      });
    }
  }
  options.push({ key: 'leave', label: 'Leave it', note: `${into} keeps ${rupees(c.ahead[0]?.budget ?? c.nextBudget)}${olderNote(c)}`, run: () => answer(true, null), selected: answered('leave') });

  const m = props.making;
  const limit = m ? paise(m.set + (m.carriedIn ?? 0) - (m.takenOff ?? 0)) : null;
  const spent = limit !== null ? paise(limit - c.amount) : null;
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" onPress={() => router.push(budgetHref(c.category.id, month))} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <CategoryIcon category={c.category} />
        <View style={styles.grow}>
          <Text style={styles.name} numberOfLines={1}>
            {c.category.name}
          </Text>
          {spent !== null && limit !== null && (
            <Text style={styles.meta}>
              {rupees(spent)} of {rupees(limit)}
              {props.over && props.over.average > 0 ? ` · usually ${rupees(props.over.average)}` : ''}
            </Text>
          )}
        </View>
        <Text style={left ? [styles.amount, styles.toneGood] : styles.over}>
          {rupees(size)} {left ? 'left' : 'over'}
        </Text>
      </Pressable>
      {props.updated && <UpdatedLine text={props.updated} />}
      {limit !== null && <Making making={m} month={month} limit={limit} />}
      {props.cause && (
        <View style={styles.cause}>
          <Feather name="cpu" size={12} color={colors.muted} style={styles.causeIcon} />
          <Text style={styles.causeText}>{props.cause}</Text>
        </View>
      )}
      {props.over && props.over.payees.length > 0 && (
        <Text style={styles.meta}>{props.over.payees.map((p) => `${p.merchant} ${p.count}× ${rupees(p.amount)}`).join(' · ')}</Text>
      )}
      <View style={styles.row}>
        <View style={styles.grow}>
          {asking ? (
            <Text style={styles.question}>What happens to the {rupees(size)} in {into}?</Text>
          ) : (
            <View style={styles.answer}>
              <Feather name="check" size={14} color={colors.primary} />
              <Text style={styles.answerText}>
                {c.answer === 0
                  ? `Left as it was. ${into} keeps its usual budget.`
                  : c.answer! > 0
                    ? `${rupees(c.answer!)} carried into ${into}.`
                    : `${rupees(-c.answer! as Paise)} taken off from ${into}, ${spreadText(c.spread)}.`}
              </Text>
            </View>
          )}
        </View>
        {!asking && (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setChanging(true)}>
            <Text style={styles.link}>Change</Text>
          </Pressable>
        )}
      </View>
      {asking && (
        <View accessibilityRole="radiogroup">
          {options.map((o, i) => (
            <Pressable
              key={o.key}
              accessibilityRole="radio"
              accessibilityState={{ selected: o.selected, disabled: busy }}
              onPress={o.run}
              style={({ pressed }) => [styles.option, i > 0 && !o.selected && !options[i - 1]!.selected && styles.divided, o.selected && styles.optionOn, pressed && styles.pressed]}
            >
              <View style={[styles.radio, o.selected && styles.radioOn]}>{o.selected && <View style={styles.radioDot} />}</View>
              <View style={styles.grow}>
                <Text style={styles.optionLabel}>{o.label}</Text>
                <Text style={styles.meta}>{o.note}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function Choice({ label, primary, onPress }: { label: string; primary?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.choice, primary && styles.choicePrimary, pressed && styles.pressed]}>
      <Text style={[styles.choiceText, primary && styles.choiceTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { paddingHorizontal: 20, paddingBottom: 48, gap: 10 },
  months: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.3 },
  month: { fontSize: 16, fontWeight: '600', color: colors.text, minWidth: 140, textAlign: 'center' },
  heroMuted: { fontSize: 13, color: colors.heroMuted },
  heroNote: { fontSize: 14, color: colors.heroText, lineHeight: 20 },
  big: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  bigAmount: { fontSize: 32, fontWeight: '700', color: colors.heroText, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  stats: { flexDirection: 'row', gap: 10, marginTop: 4 },
  stat: { flex: 1, minWidth: 0, gap: 2 },
  statLabel: { fontSize: 12, color: colors.heroMuted },
  statAmount: { fontSize: 16, fontWeight: '700', color: colors.heroText, fontVariant: ['tabular-nums'] },
  card: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 8 },
  pressed: { opacity: 0.85 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  amount: { fontSize: 14, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  of: { color: colors.muted, fontWeight: '400' },
  over: { fontSize: 14, fontWeight: '700', color: colors.warning, fontVariant: ['tabular-nums'] },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingLeft: 46, minHeight: 28, alignItems: 'center' },
  lineText: { fontSize: 13, color: colors.secondary, flex: 1 },
  lineAmount: { fontSize: 13, color: colors.secondary, fontVariant: ['tabular-nums'] },
  subhead: { fontSize: 12, fontWeight: '600', color: colors.muted, paddingLeft: 46, marginTop: 2 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 46 },
  carryAll: { flexDirection: 'row' },
  cover: { gap: 8, paddingLeft: 46 },
  flush: { paddingLeft: 0 },
  answer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  answerText: { fontSize: 13, color: colors.secondary, flex: 1 },
  link: { fontSize: 13, fontWeight: '600', color: colors.primary },
  choice: { minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  choicePrimary: { backgroundColor: colors.ink, borderColor: colors.ink },
  choiceText: { fontSize: 13, fontWeight: '600', color: colors.text },
  choiceTextPrimary: { color: colors.onInk },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  centre: { textAlign: 'center' },
  bold: { fontWeight: '700' },
  note: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, gap: 10 },
  noteOpen: { backgroundColor: colors.warningSurface },
  noteOpenText: { fontSize: 13, color: colors.warning, lineHeight: 19 },
  noteClosed: { backgroundColor: colors.primarySurface },
  noteClosedText: { fontSize: 13, color: colors.text, lineHeight: 19 },
  since: { backgroundColor: colors.warningSurface, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, gap: 8 },
  sinceTitle: { fontSize: 14, fontWeight: '700', color: colors.warning },
  sinceRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minHeight: 24 },
  sinceText: { fontSize: 13, color: colors.text, lineHeight: 19 },
  sinceAmount: { fontSize: 13, fontWeight: '600', color: colors.text, lineHeight: 19, fontVariant: ['tabular-nums'] },
  updatedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  updatedTag: { fontSize: 11, fontWeight: '700', color: colors.warning, backgroundColor: colors.warningSurface, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  updatedText: { fontSize: 13, color: colors.warning },
  close: { gap: 8, marginTop: 12 },
  closeButton: { minHeight: 50, borderRadius: 14, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  closeText: { fontSize: 15, fontWeight: '700', color: colors.onInk },
  cause: { flexDirection: 'row', gap: 6, paddingLeft: 46 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', flexGrow: 1, padding: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 2 },
  tileLabel: { fontSize: 12, color: colors.muted },
  tileValue: { fontSize: 19, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  tileNote: { fontSize: 12, fontWeight: '600', color: colors.muted },
  toneWarn: { color: colors.warning },
  toneGood: { color: colors.primary },
  ai: { padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, gap: 6 },
  aiWaiting: { padding: 14, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border },
  aiLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  aiLabelText: { fontSize: 12, fontWeight: '600', color: colors.muted },
  aiText: { fontSize: 14, color: colors.text, lineHeight: 21 },
  aiSection: { gap: 6, marginTop: 6 },
  aiHeading: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.muted },
  aiItem: { fontSize: 14, color: colors.text, lineHeight: 21 },
  tryNext: { backgroundColor: colors.primarySurface, borderRadius: 12, padding: 12 },
  tryNextHeading: { color: colors.primary },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 14, height: BAR_HEIGHT + 40, paddingHorizontal: 6 },
  budgetLine: { position: 'absolute', left: 0, right: 0, height: 1.5, backgroundColor: colors.muted, opacity: 0.7 },
  barColumn: { flex: 1, alignItems: 'center', gap: 4 },
  bar: { width: '100%', borderTopLeftRadius: 6, borderTopRightRadius: 6, opacity: 0.85 },
  barAmount: { fontSize: 11, color: colors.secondary, fontVariant: ['tabular-nums'] },
  barMonth: { fontSize: 11, color: colors.muted, height: 14 },
  levels: { flexDirection: 'row', gap: 8 },
  level: { flex: 1, minHeight: 56, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', gap: 2 },
  levelOn: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySurface },
  levelLabel: { fontSize: 11, color: colors.muted },
  levelLabelOn: { color: colors.primary, fontWeight: '600' },
  levelAmount: { fontSize: 15, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  oneOff: { fontSize: 12, lineHeight: 18, color: colors.secondary, backgroundColor: colors.background, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  ignore: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 8, marginLeft: 'auto' },
  ignoreText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  ignoredHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 4, marginTop: 4 },
  countPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.border },
  countText: { fontSize: 12, fontWeight: '600', color: colors.secondary },
  ignoredCard: { borderStyle: 'dashed', paddingVertical: 4 },
  ignoredRow: { minHeight: 60 },
  dim: { color: colors.secondary },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 12 },
  optionOn: { backgroundColor: colors.primarySurface },
  optionLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  radioOn: { borderColor: colors.ink },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.ink },
  causeIcon: { marginTop: 3 },
  making: { borderRadius: 12, backgroundColor: colors.background, paddingVertical: 8, paddingHorizontal: 12, gap: 4 },
  makingRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  makingText: { fontSize: 13, color: colors.muted, flex: 1 },
  makingAmount: { fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] },
  makingTotal: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 },
  makingStrong: { color: colors.text, fontWeight: '600' },
  question: { fontSize: 14, fontWeight: '600', color: colors.text },
  dividedRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
  causeText: { fontSize: 13, color: colors.secondary, lineHeight: 19, flex: 1, fontStyle: 'italic' },
}));

/** HOME-5 (decision 0059): the month's findings worth a look; nothing when there are none. */
function MonthLeaks({ month }: { month: MonthKey }) {
  const { data } = useLedger<LeakData | null>(loadLeaks, null, 'month-leaks');
  const shown = data ? monthLeaks(data.leaks, month) : [];
  if (!data || shown.length === 0) return null;
  return (
    <>
      <SectionTitle>Worth a look</SectionTitle>
      {shown.map((leak) => (
        <LeakNote key={leak.key} leak={leak} data={data} />
      ))}
    </>
  );
}

/** BUD-7 (decision 0064): goals behind plan, in fixed words with the phone's numbers (no AI needed). */
function GoalsBehind() {
  const styles = useStyles();
  const { data } = useLedger<GoalView[]>(listGoals, [], 'review-goals');
  const lines = data.flatMap((v) => {
    const line = behindLine(v, rupees, (d) => formatDate(`${d}T12:00:00`));
    return line ? [line] : [];
  });
  if (lines.length === 0) return null;
  return (
    <>
      <SectionTitle>Goals</SectionTitle>
      <Pressable accessibilityRole="button" onPress={() => router.push('/goals')}>
        <Card style={{ padding: 16, gap: 8 }}>
          {lines.map((line) => (
            <Text key={line} style={styles.meta}>
              {line}
            </Text>
          ))}
        </Card>
      </Pressable>
    </>
  );
}

/** NW-8 (decision 0065): the step the user is on, how ready money moved since last month and the first move, in fixed words. */
function CheckupLine({ month }: { month: MonthKey }) {
  const styles = useStyles();
  const { data } = useLedger<ReviewStep | null>(() => reviewStep(month), null, `review-checkup:${month}`);
  if (!data) return null;
  const change = data.change === null ? null : data.change === 0 ? 'Ready money is the same as last month.' : data.change > 0 ? `Ready money up ${checkupMoney(data.change)} since last month.` : `Ready money down ${checkupMoney(-data.change)} since last month.`;
  const move = data.checkup.moves[0];
  return (
    <>
      <SectionTitle>Money check-up</SectionTitle>
      <Pressable accessibilityRole="button" onPress={() => router.push('/checkup')}>
        <Card style={{ padding: 16, gap: 6 }}>
          <Text style={styles.name}>{data.step ? STEP_GOALS[data.step] : 'Every step done'}</Text>
          {change && <Text style={styles.meta}>{change}</Text>}
          {move && <Text style={styles.meta}>Next: {moveText(move).text}</Text>}
        </Card>
      </Pressable>
    </>
  );
}
