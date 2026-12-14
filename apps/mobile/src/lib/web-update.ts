/**
 * The web app's update check (decision 0050). Phones get updates through
 * expo-updates instead (lib/updates.ts), so on Android there is nothing to do.
 */
export type WebUpdate = { ready: boolean; id: string; apply: () => void };

const NONE: WebUpdate = { ready: false, id: '', apply: () => {} };

export function useWebUpdate(): WebUpdate {
  return NONE;
}

/** Tells the web page the app is running, so it never offers a repair. */
export function markStarted(): void {}
