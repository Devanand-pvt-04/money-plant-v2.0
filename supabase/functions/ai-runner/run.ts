// One run of the AI runner (decision 0047): claim jobs, ask the model, check
// the answers and write them back, until the queue is empty, the time is up
// or no service can answer. The queue is passed in, so this runs under tests.
//
// Logs job IDs, kinds, timings and which service answered: never payloads or
// answers, which hold users' merchant names and amounts.

import { runAsk } from './ask.ts';
import { runCategorise, type CategorisePayload } from './categorise.ts';
import { runDraft } from './draft.ts';
import { runExplain } from './explain.ts';
import { runIcon } from './icon.ts';
import { AllUnavailable, type Model } from './model.ts';
import { runMonthReview } from './month-review.ts';

export type JobKind = 'categorise' | 'month_review' | 'icon' | 'explain' | 'draft_entry' | 'ask';

export interface Job {
  id: string;
  kind: JobKind;
  payload: unknown;
  attempts: number;
}

/** The ai_jobs queue: the database functions in supabase/migrations. */
export interface Queue {
  claim(limit: number, kinds: readonly JobKind[]): Promise<Job[]>;
  complete(id: string, result: object): Promise<boolean>;
  /** A bad answer: the job is queued again once, then failed. */
  fail(id: string, error: string): Promise<boolean>;
  /** No service could answer: the jobs wait, and the try isn't counted. */
  release(ids: readonly string[]): Promise<number>;
}

export type Log = (line: string) => void;

type Handler = (model: Model, payload: unknown) => Promise<object>;

export const handlers: Record<JobKind, Handler> = {
  categorise: runCategorise,
  icon: runIcon,
  month_review: runMonthReview,
  explain: runExplain,
  draft_entry: runDraft,
  ask: runAsk,
};

export const KINDS = Object.keys(handlers) as JobKind[];

/** Jobs claimed at a time (the database hands out at most 20). */
export const BATCH = 20;

export interface RunSummary {
  claimed: number;
  done: number;
  failed: number;
  released: number;
  /** No service could answer: stop until the next start. */
  exhausted: boolean;
}

const answeredBy = (model: Model) => (model as Model & { lastAnswered?: () => string | null }).lastAnswered?.() ?? model.name;

/**
 * Claims one batch and runs it. Categorise jobs that share a category list go
 * to the model together; if that fails they run one by one, so one odd
 * merchant can't sink the rest. When no service can answer, every job of the
 * batch not yet answered goes back to the queue.
 */
export async function runOnce(queue: Queue, model: Model, log: Log, now: () => number = Date.now, deadline = Infinity): Promise<RunSummary> {
  const jobs = await queue.claim(BATCH, KINDS);
  const summary: RunSummary = { claimed: jobs.length, done: 0, failed: 0, released: 0, exhausted: false };
  const finished = new Set<string>();

  const runJob = async (job: Job) => {
    const started = now();
    try {
      const result = await handlers[job.kind](model, job.payload);
      await queue.complete(job.id, result);
      summary.done++;
      log(`${job.id} ${job.kind} done by ${answeredBy(model)} in ${now() - started} ms`);
    } catch (error) {
      if (error instanceof AllUnavailable) throw error;
      const reason = (error as Error).message.slice(0, 200);
      await queue.fail(job.id, reason);
      summary.failed++;
      log(`${job.id} ${job.kind} failed (attempt ${job.attempts}): ${reason}`);
    }
    finished.add(job.id);
  };

  const runGroup = async (group: readonly Job[]) => {
    if (group.length === 1) return runJob(group[0]!);
    const started = now();
    const payloads = group.map((job) => job.payload as Partial<CategorisePayload> | null);
    const merged = { items: payloads.flatMap((p) => (Array.isArray(p?.items) ? p.items : [])), categories: payloads[0]?.categories };
    let answers;
    try {
      answers = (await runCategorise(model, merged)).results;
    } catch (error) {
      if (error instanceof AllUnavailable) throw error;
      log(`${group.length} categorise jobs together failed (${(error as Error).message.slice(0, 120)}); running them one by one`);
      for (const job of group) await runJob(job);
      return;
    }
    for (const job of group) {
      const merchant = (job.payload as Partial<CategorisePayload> | null)?.items?.[0]?.merchant;
      const answer = answers.find((a) => a.merchant === merchant);
      if (answer) {
        await queue.complete(job.id, { results: [answer] });
        summary.done++;
      } else {
        await queue.fail(job.id, 'bad payload');
        summary.failed++;
      }
      finished.add(job.id);
    }
    log(`${group.length} categorise jobs done together by ${answeredBy(model)} in ${now() - started} ms`);
  };

  // Each categorise job is one merchant; a group holds at most 25, the most one request carries.
  const groups = new Map<string, Job[]>();
  const others: Job[] = [];
  for (const job of jobs) {
    if (job.kind !== 'categorise') {
      others.push(job);
      continue;
    }
    const key = JSON.stringify((job.payload as Partial<CategorisePayload> | null)?.categories ?? null);
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }

  const release = async () => {
    const waiting = jobs.filter((job) => !finished.has(job.id)).map((job) => job.id);
    summary.released = waiting.length > 0 ? await queue.release(waiting) : 0;
    return waiting.length;
  };
  try {
    // Out of time: what is left goes back to the queue for the next run, not counted as a try.
    const units: (() => Promise<void>)[] = [...others.map((job) => () => runJob(job)), ...[...groups.values()].map((group) => () => runGroup(group))];
    for (const unit of units) {
      if (now() >= deadline) {
        await release();
        break;
      }
      await unit();
    }
  } catch (error) {
    if (!(error instanceof AllUnavailable)) throw error;
    summary.exhausted = true;
    log(`${error.message}; ${await release()} jobs wait for the next run`);
  }
  return summary;
}

/** Runs batches until the queue is empty, no service can answer, or `deadline` (ms since epoch) passes. */
export async function runUntil(queue: Queue, model: Model, log: Log, deadline: number, now: () => number = Date.now): Promise<RunSummary> {
  const total: RunSummary = { claimed: 0, done: 0, failed: 0, released: 0, exhausted: false };
  while (now() < deadline) {
    const one = await runOnce(queue, model, log, now, deadline);
    total.claimed += one.claimed;
    total.done += one.done;
    total.failed += one.failed;
    total.released += one.released;
    if (one.exhausted) {
      total.exhausted = true;
      break;
    }
    if (one.claimed === 0) break;
  }
  return total;
}
