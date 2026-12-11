import { useEffect, useState } from 'react';
import { kvGet, kvSet } from './kv';

/**
 * Bumped when what the consent screen says changes, so it is shown again.
 * v2 starts at 1: phones moving from v1 are fresh installs.
 */
const CONSENT_KEY = 'consent.v1';
/** When the user agreed to a consent screen that names the AI services. Read by ai-settings. */
export const AI_CONSENT_KEY = 'consent.ai';

const listeners = new Set<(given: boolean) => void>();

/** ACC-5: whether this user agreed to the consent screen on this phone. null while it is read. */
export function useConsent(userId: string | undefined): boolean | null {
  const [given, setGiven] = useState<boolean | null>(null);

  useEffect(() => {
    if (!userId) {
      setGiven(null);
      return;
    }
    let live = true;
    kvGet(CONSENT_KEY)
      .then((value) => live && setGiven(value !== null))
      .catch(() => live && setGiven(false));
    listeners.add(setGiven);
    return () => {
      live = false;
      listeners.delete(setGiven);
    };
  }, [userId]);

  return given;
}

export async function giveConsent(): Promise<void> {
  const now = new Date().toISOString();
  // The consent screen names the AI services (decision 0047), so agreeing turns AI on.
  await kvSet(AI_CONSENT_KEY, now);
  await kvSet(CONSENT_KEY, now);
  for (const listener of listeners) listener(true);
}
