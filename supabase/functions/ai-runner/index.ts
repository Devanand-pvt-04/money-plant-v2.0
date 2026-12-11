// AI runner edge function (decision 0047).
//
// Claims queued ai_jobs, asks Groq (then Cloudflare Workers AI when Groq is at
// its limit), checks each answer against the job's rules and writes it back.
// The app never calls it and never calls a model.
//
// Started by the categorise function after it queues jobs, by the database
// when a phone queues a month review or icon job, and by a pg_cron sweep every
// 5 minutes (20261210000001_ai_runner_kick.sql). It answers at once with 202
// and does the work in the background, for at most RUN_SECONDS.
//
// Callers: the database, with AI_RUNNER_SECRET in X-Runner-Secret, or another
// edge function with the service role key as its bearer token. Everyone else
// gets 401. Deployed with verify_jwt off (supabase/config.toml), because the
// database's call carries no sign-in.
//
// Secrets (Supabase edge function secrets, never in the repo):
//   GROQ_API_KEY                                  Groq, asked first
//   CLOUDFLARE_AI_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN Cloudflare Workers AI, the fallback
//   AI_RUNNER_SECRET                              what the database sends (also in Vault)
//   GROQ_MODEL, CLOUDFLARE_AI_MODEL               optional, to try another model
// With no AI keys the runner claims nothing, so jobs wait.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { cloudflare, fallback, groq, type Model } from './model.ts';
import { KINDS, runUntil, type Job, type Queue } from './run.ts';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** How long one run may claim new work; the function's own limit is longer. */
const RUN_SECONDS = 60;
/** Categorise answers at or above this are shared with everyone through the merchants table. */
const SHARE_CONFIDENCE = 0.8;
const KEY_PATTERN = /^[a-z_]+(\.[a-z_]+)?$/;
const MAX_RESULT_BYTES = 60_000;

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Services at their limit, remembered while this function stays warm. */
const blocked = new Map<string, number>();
let running: Promise<unknown> | null = null;

/** Compares in constant time, so a secret can't be guessed a character at a time. */
async function same(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function allowed(request: Request): Promise<boolean> {
  const secret = Deno.env.get('AI_RUNNER_SECRET');
  const given = request.headers.get('X-Runner-Secret');
  if (secret && secret.length >= 32 && given && (await same(given, secret))) return true;
  const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  return !!bearer && !!serviceKey && (await same(bearer, serviceKey));
}

function models(): Model[] {
  const list: Model[] = [];
  const groqKey = Deno.env.get('GROQ_API_KEY');
  if (groqKey) list.push(groq(groqKey, Deno.env.get('GROQ_MODEL') || undefined));
  const account = Deno.env.get('CLOUDFLARE_AI_ACCOUNT_ID');
  const token = Deno.env.get('CLOUDFLARE_AI_TOKEN');
  if (account && token) list.push(cloudflare(account, token, Deno.env.get('CLOUDFLARE_AI_MODEL') || undefined));
  return list;
}

/**
 * A confident categorise answer joins the shared merchants table, so every
 * user's phone gets it from the dictionary (decision 0012). A merchant the
 * table already has (a user confirmed it, say) is left as it is.
 */
async function shareConfident(result: object): Promise<void> {
  const answers = (result as { results?: { merchant: string; key: string | null; name: string | null; confidence: number }[] }).results ?? [];
  const rows = answers
    .filter((a) => a.key && KEY_PATTERN.test(a.key) && a.confidence >= SHARE_CONFIDENCE && a.merchant.length <= 80 && !/\d{6,}/.test(a.merchant))
    .map((a) => ({
      normalised_name: a.merchant,
      display_name: a.name?.slice(0, 80) ?? null,
      category_key: a.key!,
      confidence: Math.round(a.confidence * 100) / 100,
      created_by: 'ai',
    }));
  if (rows.length === 0) return;
  const { error } = await admin.from('merchants').upsert(rows, { onConflict: 'normalised_name', ignoreDuplicates: true });
  if (error) console.error('ai-runner: sharing an answer failed', error.code);
}

const queue: Queue = {
  async claim(limit, kinds) {
    const { data, error } = await admin.rpc('claim_ai_jobs', { p_limit: limit, p_kinds: kinds });
    if (error) throw new Error(`claim failed (${error.code})`);
    return (data ?? []).map((job: Job) => ({ id: job.id, kind: job.kind, payload: job.payload, attempts: job.attempts }));
  },
  async complete(id, result) {
    if (JSON.stringify(result).length > MAX_RESULT_BYTES) return this.fail(id, 'answer too large');
    const { data, error } = await admin.rpc('complete_ai_job', { p_id: id, p_result: result });
    if (error) throw new Error(`complete failed (${error.code})`);
    if (data === true && 'results' in result) await shareConfident(result);
    return data === true;
  },
  async fail(id, reason) {
    const { data, error } = await admin.rpc('fail_ai_job', { p_id: id, p_error: reason.slice(0, 200) });
    if (error) throw new Error(`fail failed (${error.code})`);
    return data === true;
  },
  async release(ids) {
    const { data, error } = await admin.rpc('release_ai_jobs', { p_ids: ids });
    if (error) throw new Error(`release failed (${error.code})`);
    return Number(data ?? 0);
  },
};

async function run(list: Model[]): Promise<void> {
  const started = Date.now();
  const deadline = started + RUN_SECONDS * 1000;
  try {
    const summary = await runUntil(queue, fallback(list, { blocked }), (line) => console.log(`ai-runner: ${line}`), deadline);
    if (summary.claimed > 0) {
      console.log(`ai-runner: run took ${Date.now() - started} ms: ${summary.done} done, ${summary.failed} failed, ${summary.released} waiting`);
    }
    // Out of time with work left: start a fresh run rather than wait for the sweep.
    if (!summary.exhausted && summary.released > 0) {
      await fetch(`${supabaseUrl}/functions/v1/ai-runner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}` },
        body: '{}',
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
  } catch (error) {
    // Losing the database mid-run: claimed jobs time out and go back to the queue on their own.
    console.error(`ai-runner: run stopped (${(error as Error).message.slice(0, 200)})`);
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!(await allowed(request))) return json({ error: 'unauthorised' }, 401);

  const list = models();
  if (list.length === 0) {
    console.log('ai-runner: no AI keys set (GROQ_API_KEY, or CLOUDFLARE_AI_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN); jobs wait');
    return json({ started: false, reason: 'not_configured' });
  }
  // One run at a time in this instance; another instance claims different jobs.
  if (running) return json({ started: false, reason: 'running' }, 202);
  running = run(list).finally(() => {
    running = null;
  });
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(running);
  else await running;
  return json({ started: true, kinds: KINDS }, 202);
});
