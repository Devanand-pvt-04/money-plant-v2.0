import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

/** The root of every screen. Sign-in, the app lock and sync join it as they move over from v1. */
export default function RootLayout() {
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
