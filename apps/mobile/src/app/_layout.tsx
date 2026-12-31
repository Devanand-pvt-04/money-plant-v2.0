import { useEffect, useMemo, useRef, useState } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { ActivityIndicator, View } from 'react-native';
import { Text } from '@/components/text';
import { AppLock } from '@/components/app-lock';
import { ErrorScreen } from '@/components/error-screen';
import { Button, useColors } from '@/components/ui';
import { UpdateBanner } from '@/components/update-banner';
import { useConsent } from '@/lib/consent';
import { flushErrors, reportError, watchErrors } from '@/lib/errors';
import { DEFAULT_ACTION_IDENTIFIER, clearLastNotificationResponse, useLastNotificationResponse } from '@/lib/notification-response';
import { applyHideInRecents } from '@/lib/privacy';
import { watchSharedItems } from '@/lib/realtime';
import { startedAt, startedFromRestart } from '@/lib/restart-log';
import { useSession } from '@/lib/session';
import { followSystemScheme, useScheme } from '@/lib/theme';
import { restartApp } from '@/lib/updates';
import { markStarted } from '@/lib/web-update';
import { refreshWidgets, startWidgetUpdates } from '@/widgets';
import { onWidgetTarget, takePendingWidgetTarget } from '@/widgets/links';

watchErrors();

/** A crash anywhere below shows a way back instead of a blank screen, and is logged. */
export const ErrorBoundary = ErrorScreen;

/** The root of every screen: sign-in until there is a session, then the consent screen until the user agrees (ACC-5), then the app, behind the app lock (ACC-2). Sync joins it later. */
/** How long the first screen may wait before it says what it's waiting for. */
const SLOW_START_MS = 8_000;

/**
 * True once the app has waited too long on one startup step. The step is
 * logged once (as a non-fatal error with how long it took), so a start that
 * hangs shows up in the error log even when nothing crashed.
 */
function useSlowStart(step: 'session' | 'consent' | null): boolean {
  const [slow, setSlow] = useState(false);
  const started = useRef(Date.now());
  const slowStep = useRef<string | null>(null);
  useEffect(() => {
    if (!step) {
      if (slowStep.current) {
        reportError(new Error(`Slow start: waited on ${slowStep.current}, ready after ${Math.round((Date.now() - started.current) / 1000)} s`), 'startup');
        slowStep.current = null;
      }
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => {
      slowStep.current = step;
      setSlow(true);
    }, SLOW_START_MS);
    return () => clearTimeout(timer);
  }, [step]);
  return slow;
}

export default function RootLayout() {
  const colors = useColors();
  const scheme = useScheme();
  // The navigator's own surfaces (headers, cards) follow the theme too.
  const navigationTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.background,
        card: colors.background,
        text: colors.text,
        border: colors.border,
        notification: colors.warning,
      },
    };
  }, [scheme, colors]);

  useEffect(() => followSystemScheme(), []);
  // The web page offers a repair if the app never gets this far (decision 0050).
  useEffect(() => markStarted(), []);
  // The window behind the app, so screen transitions never flash white in dark mode.
  // It follows the scheme when it switches, not only at start.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => {});
  }, [colors.background]);

  const { session, loading } = useSession();
  const signedIn = session !== null;
  const consented = useConsent(session?.user.id);
  const ready = signedIn && consented === true;
  const waitingFor = loading ? 'session' : signedIn && consented === null ? 'consent' : null;
  const slow = useSlowStart(waitingFor);
  const userId = ready ? session.user.id : null;
  // Decision 0026: a friend's change to a shared item arrives within seconds.
  useEffect(() => (userId ? watchSharedItems(userId) : undefined), [userId]);
  // Balances stay out of the recent apps view once there is a ledger to hide.
  const sessionUserId = session?.user.id;
  useEffect(() => {
    void (sessionUserId ? applyHideInRecents() : applyHideInRecents(false));
  }, [sessionUserId]);
  // A start that followed the app's own restart for an update is logged with
  // how long it took to open, so a run of restarts or a slow return from one
  // shows up in the error log.
  const restartLogged = useRef(false);
  useEffect(() => {
    const restart = startedFromRestart();
    if (!ready || !restart || restartLogged.current) return;
    restartLogged.current = true;
    const seconds = Math.round((Date.now() - startedAt) / 100) / 10;
    reportError(new Error(`Restart: ${restart.reason}, ${restart.count} in a row, open after ${seconds} s`), 'restart');
  }, [ready]);
  // Errors saved while offline or signed out go up once there is a session.
  useEffect(() => {
    if (userId) void flushErrors();
  }, [userId]);
  const lastResponse = useLastNotificationResponse();
  const handledResponse = useRef<string | null>(null);

  // A tapped notification (a budget alert, the month review) opens its screen once signed in.
  useEffect(() => {
    if (!ready || !lastResponse || lastResponse.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) return;
    const { identifier, content } = lastResponse.notification.request;
    const url = content.data?.url;
    if (typeof url !== 'string' || handledResponse.current === identifier) return;
    handledResponse.current = identifier;
    // Android keeps the last tapped notification across launches; clearing it stops every cold start reopening that screen.
    clearLastNotificationResponse();
    router.push(url as never);
  }, [lastResponse, ready]);

  // HOME-4: widgets redraw after changes while the app is open, and show "Open Money Plant" once signed out.
  useEffect(() => (ready ? startWidgetUpdates() : undefined), [ready]);
  useEffect(() => {
    if (!loading && !signedIn) void refreshWidgets();
  }, [loading, signedIn]);
  // A tapped widget opens its screen over Home once the app is ready (decision 0036).
  useEffect(() => {
    if (!ready) return;
    const openWaiting = () => {
      const target = takePendingWidgetTarget();
      if (target) setTimeout(() => router.push(target as never), 0);
    };
    openWaiting();
    return onWidgetTarget(openWaiting);
  }, [ready]);

  if (waitingFor) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} size="large" />
        {slow && (
          <>
            <Text style={{ fontSize: 15, color: colors.text, textAlign: 'center', lineHeight: 21 }}>
              {waitingFor === 'session'
                ? 'Still checking your sign-in. After a while away this needs the internet, so a slow connection holds it up.'
                : 'Still opening your data on this phone.'}
            </Text>
            <Button title="Try again" variant="secondary" onPress={() => void restartApp()} />
          </>
        )}
      </View>
    );
  }

  // Screens opened over the tabs share one plain header.
  const headed = (title: string) => ({
    headerShown: true,
    title,
    headerShadowVisible: false,
    headerStyle: { backgroundColor: colors.background },
    headerTintColor: colors.text,
  });

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={ready}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="add-account" options={{ ...headed('Add account'), presentation: 'modal' }} />
          <Stack.Screen name="quick-add" options={{ presentation: 'modal' }} />
          <Stack.Screen name="transaction/[id]" options={headed('Entry')} />
          <Stack.Screen name="account/[id]" options={headed('Account')} />
          <Stack.Screen name="account/balance" options={headed('Set balance')} />
          <Stack.Screen name="account/details" options={headed('Account details')} />
          <Stack.Screen name="account/limit" options={headed('Credit limit')} />
          <Stack.Screen name="account/cycle" options={headed('Billing cycle')} />
          <Stack.Screen name="account-types" options={headed('Account types')} />
          <Stack.Screen name="money/[group]" options={headed('')} />
          <Stack.Screen name="holding-cost" options={{ ...headed('What you paid'), presentation: 'modal' }} />
          <Stack.Screen name="deposit" options={{ ...headed('Deposit terms'), presentation: 'modal' }} />
          <Stack.Screen name="budget/[id]" options={headed('Budget')} />
          <Stack.Screen name="budget-defaults" options={headed('Every-month budgets')} />
          <Stack.Screen name="month-review" options={headed('Month review')} />
          <Stack.Screen name="safe-to-spend" options={headed('Safe to spend')} />
          <Stack.Screen name="worth-a-look" options={headed('Worth a look')} />
          <Stack.Screen name="rescue/[id]" options={headed("Didn't make this payment?")} />
          <Stack.Screen name="goals" options={headed('Goals and yearly costs')} />
          <Stack.Screen name="payday" options={headed('Payday plan')} />
          <Stack.Screen name="checkup/index" options={headed('Money check-up')} />
          <Stack.Screen name="checkup/[step]" options={headed('Check-up workings')} />
          <Stack.Screen name="settings" options={headed('Settings')} />
          <Stack.Screen name="profile" options={headed('Profile')} />
          <Stack.Screen name="data" options={headed('Your data')} />
          <Stack.Screen name="health" options={headed('Health')} />
          <Stack.Screen name="categories" options={headed('Categories')} />
          <Stack.Screen name="category/[id]" options={headed('Category')} />
          <Stack.Screen name="review" options={headed('Review')} />
          <Stack.Screen name="capture" options={headed('Bank SMS')} />
          <Stack.Screen name="statement-import" options={{ ...headed('Import a statement'), presentation: 'modal' }} />
          <Stack.Screen name="cas-import" options={{ ...headed('Import investments'), presentation: 'modal' }} />
          <Stack.Screen name="rules" options={headed('Rules and patterns')} />
          <Stack.Screen name="rule/[id]" options={headed('Rule')} />
          <Stack.Screen name="recurring/index" options={headed('Recurring payments')} />
          <Stack.Screen name="recurring/[id]" options={headed('Recurring payment')} />
          <Stack.Screen name="person/[id]" options={headed('Person')} />
          <Stack.Screen name="person/details" options={headed('Details')} />
          <Stack.Screen name="person/pay" options={{ ...headed('Pay'), presentation: 'modal' }} />
          <Stack.Screen name="pay" options={{ presentation: 'modal' }} />
          <Stack.Screen name="item/new" options={{ ...headed('With someone'), presentation: 'modal' }} />
          <Stack.Screen name="item/[id]" options={headed('')} />
          <Stack.Screen name="split" options={{ ...headed('Split a bill'), presentation: 'modal' }} />
          <Stack.Screen name="settle" options={{ ...headed('Settle up'), presentation: 'modal' }} />
          <Stack.Screen name="friends" options={headed('Friends')} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !ready}>
          <Stack.Screen name="consent" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
      {ready && <UpdateBanner />}
      <AppLock active={ready} />
    </ThemeProvider>
  );
}
