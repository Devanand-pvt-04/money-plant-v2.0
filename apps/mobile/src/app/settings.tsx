import { type ComponentProps, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import type { ReviewEarly } from '@money-plant/core';
import { Avatar, useMe } from '@/components/avatar';
import { Card, SectionTitle, makeStyles, useColors } from '@/components/ui';
import { aiEnabled, setAiEnabled } from '@/lib/ai-settings';
import { lockAvailable, lockEnabled, setLockEnabled, unlock } from '@/lib/lock';
import { hideInRecents, setHideInRecents } from '@/lib/privacy';
import { scheduleMonthReview } from '@/lib/review';
import { setReviewEarly, useReviewEarly } from '@/lib/review-window';
import { setRoundSummaries, useRoundSummaries } from '@/lib/rounding';
import { signOut } from '@/lib/session';
import { fetchLatestUpdate, restartToUpdate, runningVersion, updatesOn, type UpdateCheck } from '@/lib/updates';
import { setThemePreference, useThemePreference, type ThemePreference } from '@/lib/theme';
import { DELETE_ACCOUNT_URL, PRIVACY_POLICY_URL } from '@/lib/web-app';
import { setWidgetAmountsShown, widgetAmountsShown } from '@/lib/widget-settings';
import { refreshWidgets } from '@/widgets';

/** BUD-4 (decision 0043): when the month review opens, up to 3 hours before the month ends. */
const REVIEW_STARTS: { key: ReviewEarly; label: string }[] = [
  { key: 0, label: 'On the 1st' },
  { key: 1, label: '1 hr early' },
  { key: 2, label: '2 hrs' },
  { key: 3, label: '3 hrs' },
];

const THEMES: { key: ThemePreference; label: string }[] = [
  { key: 'system', label: 'Phone' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

/**
 * NAV-1: settings, opened from the avatar on Home. App holds the app lock
 * (ACC-2), hiding in recent apps and the widgets' amounts (decision 0036).
 */
export default function Settings() {
  const colors = useColors();
  const styles = useStyles();
  const theme = useThemePreference();
  const rounded = useRoundSummaries();
  const reviewEarly = useReviewEarly();
  const me = useMe();
  const lock = useLockSetting();
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [widgetAmounts, setWidgetAmounts] = useState<boolean | null>(null);
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => {
    hideInRecents().then(setHidden, () => setHidden(true));
    widgetAmountsShown().then(setWidgetAmounts, () => setWidgetAmounts(true));
    aiEnabled().then(setAi, () => setAi(false));
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Profile"
        onPress={() => router.push('/profile')}
        style={({ pressed }) => [styles.profile, pressed && styles.pressed]}
      >
        <Avatar me={me} size={48} />
        <View style={styles.grow}>
          <Text style={styles.name} numberOfLines={1}>
            {me?.name ?? 'Add your name'}
          </Text>
          {me?.email && (
            <Text style={styles.meta} numberOfLines={1}>
              {me.email}
            </Text>
          )}
        </View>
        <Feather name="chevron-right" size={18} color={colors.muted} />
      </Pressable>

      <SectionTitle>App</SectionTitle>
      <Card style={styles.card}>
        <View style={styles.row}>
          <Feather name="moon" size={18} color={colors.muted} />
          <Text style={[styles.name, styles.grow]}>Appearance</Text>
          <View style={styles.segment}>
            {THEMES.map((t) => (
              <Pressable
                key={t.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: theme === t.key }}
                onPress={() => theme !== t.key && setThemePreference(t.key)}
                style={[styles.segmentItem, theme === t.key && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, theme === t.key && styles.segmentTextOn]}>{t.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={[styles.row, styles.divided]}>
          <Feather name="hash" size={18} color={colors.muted} />
          <View style={styles.grow}>
            <Text style={styles.name}>Round off totals</Text>
            <Text style={styles.meta}>Totals, balances and charts in whole units. Entries and splits stay exact.</Text>
          </View>
          <Switch value={rounded} onValueChange={setRoundSummaries} accessibilityLabel="Round off totals" />
        </View>
        <View style={[styles.divided, styles.stack]}>
          <View style={styles.row}>
            <Feather name="file-text" size={18} color={colors.muted} />
            <View style={styles.grow}>
              <Text style={styles.name}>Month review</Text>
              <Text style={styles.meta}>
                {reviewEarly === 0
                  ? 'Opens at midnight, with a reminder at 9 am on the 1st.'
                  : `Opens at ${12 - reviewEarly} pm on the last day, so you can choose what to carry, or close the month early once your entries are in.`}
              </Text>
            </View>
          </View>
          <View style={[styles.segment, styles.segmentFull]}>
            {REVIEW_STARTS.map((r) => (
              <Pressable
                key={r.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: reviewEarly === r.key }}
                onPress={() => {
                  if (reviewEarly === r.key) return;
                  setReviewEarly(r.key);
                  scheduleMonthReview().catch(() => {});
                }}
                style={[styles.segmentItem, styles.segmentWide, reviewEarly === r.key && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, reviewEarly === r.key && styles.segmentTextOn]}>{r.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {Platform.OS !== 'web' && (
          <>
            <View style={[styles.row, styles.divided]}>
              <Feather name="lock" size={18} color={colors.muted} />
              <View style={styles.grow}>
                <Text style={styles.name}>App lock</Text>
                <Text style={styles.meta}>
                  {lock.available === false ? 'Set a screen lock on your phone to use this.' : 'Fingerprint or screen lock when the app opens'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="App lock"
                value={lock.on === true && lock.available === true}
                disabled={lock.on === null || !lock.available}
                onValueChange={(next) => void lock.toggle(next)}
              />
            </View>
            {Platform.OS === 'android' && (
              <>
                <View style={[styles.row, styles.divided]}>
                  <Feather name="eye-off" size={18} color={colors.muted} />
                  <View style={styles.grow}>
                    <Text style={styles.name}>Hide in recent apps</Text>
                    <Text style={styles.meta}>Also blocks screenshots. Turn off to take one.</Text>
                  </View>
                  <Switch
                    accessibilityLabel="Hide in recent apps"
                    value={hidden === true}
                    disabled={hidden === null}
                    onValueChange={(next) => {
                      setHidden(next);
                      void setHideInRecents(next).catch(() => setHidden(!next));
                    }}
                  />
                </View>
                <View style={[styles.row, styles.divided]}>
                  <Feather name="grid" size={18} color={colors.muted} />
                  <View style={styles.grow}>
                    <Text style={styles.name}>Show amounts on widgets</Text>
                    <Text style={styles.meta}>Off shows percentages and names only. The app lock can't cover the home screen.</Text>
                  </View>
                  <Switch
                    accessibilityLabel="Show amounts on widgets"
                    value={widgetAmounts === true}
                    disabled={widgetAmounts === null}
                    onValueChange={(next) => {
                      setWidgetAmounts(next);
                      setWidgetAmountsShown(next).then(refreshWidgets, () => setWidgetAmounts(!next));
                    }}
                  />
                </View>
              </>
            )}
          </>
        )}
        <View style={[styles.row, styles.divided]}>
          <Feather name="cpu" size={18} color={colors.muted} />
          <View style={styles.grow}>
            <Text style={styles.name}>AI suggestions</Text>
            <Text style={styles.meta}>
              Categories for shops the app doesn't know, icons for new categories and a write-up of your month review, from a hosted AI service. It
              never gets SMS text, account numbers or phone numbers.
            </Text>
          </View>
          <Switch
            accessibilityLabel="AI suggestions"
            value={ai === true}
            disabled={ai === null}
            onValueChange={(next) => {
              setAi(next);
              void setAiEnabled(next).catch(() => setAi(!next));
            }}
          />
        </View>
        <Link icon="tag" title="Categories" href="/categories" />
        <Link icon="layers" title="Account types" href="/account-types" />
        <Link icon="repeat" title="Recurring payments" href="/recurring" />
        <Link icon="zap" title="Rules and patterns" href="/rules" />
      </Card>

      {Platform.OS === 'android' && (
        <>
          <SectionTitle>Capture</SectionTitle>
          <Card style={styles.card}>
            <Link icon="message-square" title="Bank SMS" href="/capture" first />
          </Card>
        </>
      )}

      <SectionTitle>Your data</SectionTitle>
      <Card style={styles.card}>
        <Link icon="database" title="Export, clear or delete" href="/data" first />
        <Link icon="heart" title="Health" href="/health" />
        <WebLink icon="shield" title="Privacy policy" url={PRIVACY_POLICY_URL} />
        <WebLink icon="user-x" title="How deleting your account works" url={DELETE_ACCOUNT_URL} />
      </Card>

      <SectionTitle>Version</SectionTitle>
      <Card style={styles.card}>
        <UpdateRow />
      </Card>

      <Pressable accessibilityRole="button" onPress={() => void signOut()} style={({ pressed }) => [styles.signOut, pressed && styles.pressed]}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const CHECK_TEXT: Record<UpdateCheck | 'checking', string> = {
  checking: 'Checking…',
  ready: 'Downloaded. Tap to restart on it',
  latest: 'This is the latest version',
  off: 'Updates are off in this build',
  failed: "Couldn't check. Are you online?",
};

/** What version is running and when it was last updated, and a check for a newer update on tap. */
function UpdateRow() {
  const colors = useColors();
  const styles = useStyles();
  const [state, setState] = useState<UpdateCheck | 'checking' | null>(null);
  async function check() {
    if (state === 'ready') return void restartToUpdate().catch(() => setState('failed'));
    setState('checking');
    setState(await fetchLatestUpdate(true));
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => void check()}
      disabled={!updatesOn || state === 'checking'}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Feather name="refresh-cw" size={18} color={colors.muted} />
      <View style={styles.grow}>
        <Text style={styles.name}>{state === 'ready' ? 'Restart to update' : 'Check for updates'}</Text>
        <Text style={styles.meta}>{state ? CHECK_TEXT[state] : runningVersion()}</Text>
      </View>
    </Pressable>
  );
}

/** ACC-2: changing the lock either way asks to unlock first, so someone holding the phone can't turn it off. */
function useLockSetting() {
  const [on, setOn] = useState<boolean | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    lockEnabled().then(setOn, () => setOn(true));
    void lockAvailable().then(setAvailable);
  }, []);

  async function toggle(next: boolean) {
    if ((await unlock(next ? 'Turn on app lock' : 'Turn off app lock')) !== 'unlocked') return;
    // The switch stays as it was when the setting can't be saved.
    await setLockEnabled(next).then(() => setOn(next), () => {});
  }

  return { on, available, toggle };
}

function Link(props: { icon: ComponentProps<typeof Feather>['name']; title: string; href: Href; first?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(props.href)}
      style={({ pressed }) => [styles.row, !props.first && styles.divided, pressed && styles.pressed]}
    >
      <Feather name={props.icon} size={18} color={colors.muted} />
      <Text style={[styles.name, styles.grow]}>{props.title}</Text>
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </Pressable>
  );
}

/** A page on the web app (decision 0048), opened in the browser. */
function WebLink(props: { icon: ComponentProps<typeof Feather>['name']; title: string; url: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(props.url).catch(() => {})}
      style={({ pressed }) => [styles.row, styles.divided, pressed && styles.pressed]}
    >
      <Feather name={props.icon} size={18} color={colors.muted} />
      <Text style={[styles.name, styles.grow]}>{props.title}</Text>
      <Feather name="external-link" size={16} color={colors.muted} />
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 8 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 14 },
  card: { padding: 0, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  pressed: { backgroundColor: colors.pressed },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, color: colors.text },
  meta: { fontSize: 13, color: colors.muted },
  segment: { flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: 999, padding: 3 },
  segmentItem: { paddingHorizontal: 12, minHeight: 32, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.ink },
  segmentText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.onInk },
  segmentFull: { marginHorizontal: 16 },
  segmentWide: { flex: 1, alignItems: 'center' },
  stack: { paddingBottom: 12 },
  signOut: { alignSelf: 'center', marginTop: 24, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12 },
  signOutText: { fontSize: 15, fontWeight: '600', color: colors.danger },
}));
