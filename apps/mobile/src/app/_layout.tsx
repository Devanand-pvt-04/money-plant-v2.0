import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { followSystemScheme, useScheme } from '@/lib/theme';

/** The root of every screen. Sign-in, the app lock and sync join it as they move over from v1. */
export default function RootLayout() {
  const scheme = useScheme();
  useEffect(() => followSystemScheme(), []);
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
