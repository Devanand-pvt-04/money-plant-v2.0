import { useEffect, useMemo } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useColors } from '@/components/ui';
import { followSystemScheme, useScheme } from '@/lib/theme';

/** The root of every screen. Sign-in, the app lock and sync join it as they move over from v1. */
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

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </ThemeProvider>
  );
}
