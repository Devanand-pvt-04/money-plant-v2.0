import { useEffect, useMemo } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { ActivityIndicator, View } from 'react-native';
import { useColors } from '@/components/ui';
import { useConsent } from '@/lib/consent';
import { useSession } from '@/lib/session';
import { followSystemScheme, useScheme } from '@/lib/theme';

/** The root of every screen: sign-in until there is a session, then the consent screen until the user agrees (ACC-5), then the app. The app lock and sync join it later. */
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
  // The window behind the app, so screen transitions never flash white in dark mode.
  // It follows the scheme when it switches, not only at start.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => {});
  }, [colors.background]);

  const { session, loading } = useSession();
  const signedIn = session !== null;
  const consented = useConsent(session?.user.id);
  const ready = signedIn && consented === true;

  if (loading || (signedIn && consented === null)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={ready}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="add-account"
            options={{
              headerShown: true,
              title: 'Add account',
              presentation: 'modal',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
          <Stack.Screen name="quick-add" options={{ presentation: 'modal' }} />
          <Stack.Screen
            name="transaction/[id]"
            options={{
              headerShown: true,
              title: 'Entry',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
          <Stack.Screen
            name="settings"
            options={{
              headerShown: true,
              title: 'Settings',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
          <Stack.Screen
            name="profile"
            options={{
              headerShown: true,
              title: 'Profile',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
          <Stack.Screen
            name="data"
            options={{
              headerShown: true,
              title: 'Your data',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
          <Stack.Screen
            name="categories"
            options={{
              headerShown: true,
              title: 'Categories',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
            }}
          />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !ready}>
          <Stack.Screen name="consent" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
