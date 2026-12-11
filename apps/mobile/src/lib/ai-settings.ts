import { AI_CONSENT_KEY } from './consent';
import { kvGet, kvSet } from './kv';

const AI_KEY = 'ai.enabled';

const listeners = new Set<(on: boolean) => void>();

/**
 * ACC-5 (decisions 0012 and 0047): AI is on once the user accepts a consent
 * screen that names the AI services, and can be switched off in Settings.
 * Someone who agreed before the screen named them starts with it off until
 * they turn it on. Off means nothing of theirs is queued for the AI: no
 * shops, month reviews or category names. The shared dictionary still answers.
 */
export async function aiEnabled(): Promise<boolean> {
  const chosen = await kvGet(AI_KEY);
  if (chosen !== null) return chosen === 'on';
  return (await kvGet(AI_CONSENT_KEY)) !== null;
}

export async function setAiEnabled(on: boolean): Promise<void> {
  await kvSet(AI_KEY, on ? 'on' : 'off');
  for (const listener of listeners) listener(on);
}

/** Called when the switch changes, so the waiting count in Activity clears at once. */
export function onAiEnabledChange(listener: (on: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
