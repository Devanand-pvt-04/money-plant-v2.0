import { eq } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import * as Updates from 'expo-updates';
import { kv } from '@money-plant/db-schema';
import { openedDb } from './db';
import { supabase } from './supabase';

/** Supabase hands back plain objects with a message and a code; keep both rather than "[object Object]". */
export function toError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string') {
    const { message, code } = error as { message: string; code?: unknown };
    const e = new Error(typeof code === 'string' && code ? `${code} ${message}` : message);
    e.name = 'ServerError';
    return e;
  }
  return new Error(String(error));
}

/** Whether a call failed because the phone couldn't reach the server, as opposed to the server saying no. */
export function isOffline(error: unknown): boolean {
  const e = toError(error);
  return /network request failed|failed to fetch|fetch failed|FunctionsFetchError|FunctionsRelayError|AuthRetryableFetchError|timed? ?out|aborted/i.test(
    `${e.name} ${e.message}`,
  );
}

// ---- The error log (decision 0011) ----

const QUEUE_KEY = 'errors.pending';
const MAX_QUEUED = 20;

interface ErrorReport {
  id: string;
  message: string;
  stack: string | null;
  source: string;
  fatal: boolean;
  app_version: string | null;
  update_id: string | null;
  channel: string | null;
  occurred_at: string;
}

/** Digits that could be an amount, an account or a phone number never leave the phone, in errors either. */
function scrub(text: string, max: number): string {
  return text.replace(/\d[\d,.]{3,}/g, '#').slice(0, max);
}

function readQueue(): ErrorReport[] {
  const db = openedDb();
  if (!db) return [];
  try {
    const row = db.select().from(kv).where(eq(kv.key, QUEUE_KEY)).get();
    return row ? (JSON.parse(row.value) as ErrorReport[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: ErrorReport[]): void {
  const db = openedDb();
  if (!db) return;
  const value = JSON.stringify(queue.slice(-MAX_QUEUED));
  db.insert(kv).values({ key: QUEUE_KEY, value }).onConflictDoUpdate({ target: kv.key, set: { value } }).run();
}

/**
 * Records an error for the error log: the message and stack with numbers
 * taken out, where it happened and the app version, never amounts, payees or
 * SMS text. It is queued on the phone at once, synchronously, so a crash
 * that ends the app still leaves it behind, and sent at the next chance.
 * Before the database is open there is nowhere to queue it, so it is dropped.
 */
export function reportError(error: unknown, source: string, fatal = false): void {
  try {
    const e = toError(error);
    const report: ErrorReport = {
      id: Crypto.randomUUID(),
      message: scrub(`${e.name}: ${e.message}`, 500),
      stack: e.stack ? scrub(e.stack, 4000) : null,
      source: source.slice(0, 60),
      fatal,
      app_version: Updates.runtimeVersion ?? null,
      update_id: Updates.updateId ?? null,
      channel: Updates.channel ?? null,
      occurred_at: new Date().toISOString(),
    };
    writeQueue([...readQueue(), report]);
  } catch {
    // Reporting must never throw on its own.
  }
  void flushErrors();
}

let flushing: Promise<void> | null = null;

/** Sends queued errors to the error log. Needs a signed-in session; otherwise they wait. */
export function flushErrors(): Promise<void> {
  flushing ??= (async () => {
    try {
      const queue = readQueue();
      if (queue.length === 0) return;
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const { error } = await supabase.from('app_errors').upsert(queue, { onConflict: 'id', ignoreDuplicates: true });
      if (error) return;
      const sent = new Set(queue.map((r) => r.id));
      writeQueue(readQueue().filter((r) => !sent.has(r.id)));
    } catch {
      // Offline or signed out: try again next time.
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Errors thrown outside a screen (in a handler or a timer) are reported too, then handled as before. Not on the web, which has no global handler. */
export function watchErrors(): void {
  if (typeof ErrorUtils === 'undefined') return;
  const previous = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error, isFatal) => {
    reportError(error, 'global', !!isFatal);
    previous(error, isFatal);
  });
}
