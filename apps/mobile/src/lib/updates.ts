import { DevSettings, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { formatDay, formatTime } from '@/components/format';
import { passUnlockToRestart } from './lock-pass';
import { noteRestart } from './restart-log';
import { restartScreenColor } from './theme';

/** Over-the-air updates only run in release builds that have expo-updates turned on. */
export const updatesOn = Updates.isEnabled && !__DEV__;

/** A check on opening or returning to the app at most this often; Settings always checks. */
const CHECK_EVERY_MS = 15 * 60_000;
let lastCheck = 0;
let running: Promise<UpdateCheck> | null = null;

export type UpdateCheck = 'ready' | 'latest' | 'off' | 'failed';

/**
 * Downloads the newest update for this build's channel and version, if there
 * is one. A downloaded update runs after a restart; useUpdates() then reports
 * it as pending, which shows the restart banner. Concurrent calls share one run.
 */
export function fetchLatestUpdate(force = false): Promise<UpdateCheck> {
  if (!updatesOn) return Promise.resolve('off');
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return Promise.resolve('latest');
  running ??= (async (): Promise<UpdateCheck> => {
    lastCheck = Date.now();
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) return 'latest';
      // The server has a newer update than the one running. It may already be
      // downloaded (by an earlier check, say): it still needs a restart.
      await Updates.fetchUpdateAsync();
      return 'ready';
    } catch {
      return 'failed';
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Restarts the app on the downloaded update. */
export function restartToUpdate(): Promise<void> {
  passUnlockToRestart();
  noteRestart('update');
  // The reload screen is white unless told otherwise.
  return Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: restartScreenColor(), fade: true, spinner: { enabled: false } } });
}

/** Restarts the JavaScript on whatever update is newest, for a start that seems stuck. */
export function restartApp(): Promise<void> {
  if (Platform.OS === 'web') {
    window.location.reload();
    return Promise.resolve();
  }
  if (__DEV__ || !Updates.isEnabled) {
    DevSettings.reload();
    return Promise.resolve();
  }
  noteRestart('try-again');
  return Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: restartScreenColor(), spinner: { enabled: true } } });
}

/** What is running, for Settings: "2.0.7 · production · updated Mon, 15 Dec, 10:30 am". */
export function runningVersion(): string {
  const parts = [Updates.runtimeVersion ?? 'development build'];
  if (Updates.channel) parts.push(Updates.channel);
  if (Updates.isEmbeddedLaunch || !Updates.createdAt) parts.push('as installed');
  else {
    const at = Updates.createdAt.toISOString();
    parts.push(`updated ${formatDay(at)}, ${formatTime(at)}`);
  }
  return parts.join(' · ');
}
