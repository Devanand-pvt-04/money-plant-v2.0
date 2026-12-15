import { describe, expect, it } from 'vitest';
import { AllUnavailable, type Model } from '../../functions/ai-runner/model.ts';
import { runOnce, runUntil, type Job, type JobKind, type Queue } from '../../functions/ai-runner/run.ts';

const categories = [{ key: 'food', name: 'Food' }];
const categoriseJob = (n: number, merchant: string): Job => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: 'categorise',
  attempts: 1,
  payload: { items: [{ merchant, label: merchant.toUpperCase(), vpa: null, amountBand: 'under ₹100', timeOfDay: 'evening', direction: 'debit' }], categories },
});
const iconJob: Job = { id: '00000000-0000-4000-8000-000000000009', kind: 'icon', attempts: 1, payload: { name: 'Badminton' } };

function fakeQueue(jobs: Job[]) {
  const calls: { action: string; id?: string; ids?: readonly string[]; kinds?: readonly JobKind[]; result?: object; error?: string }[] = [];
  const queue: Queue = {
    claim: async (limit, kinds) => {
      calls.push({ action: 'claim', kinds });
      return jobs.splice(0, limit);
    },
    complete: async (id, result) => {
      calls.push({ action: 'complete', id, result });
      return true;
    },
    fail: async (id, error) => {
      calls.push({ action: 'fail', id, error });
      return true;
    },
    release: async (ids) => {
      calls.push({ action: 'release', ids });
      return ids.length;
    },
  };
  return { queue, calls };
}

const model = (answer: (request: { name: string }) => unknown): Model & { requests: number } => {
  const m = {
    name: 'fake',
    requests: 0,
    json: async (request: { name: string }) => {
      m.requests++;
      return answer(request);
    },
  };
  return m;
};

describe('runOnce', () => {
  it('claims every kind it can run, then completes each job, logging no merchant names', async () => {
    const { queue, calls } = fakeQueue([categoriseJob(1, 'swiggy')]);
    const lines: string[] = [];
    const summary = await runOnce(queue, model(() => ({ results: [{ merchant: 'swiggy', key: 'food', name: 'Swiggy', confidence: 0.9 }] })), (l) => lines.push(l));
    expect(summary).toMatchObject({ claimed: 1, done: 1, failed: 0, exhausted: false });
    expect(calls[0]).toEqual({ action: 'claim', kinds: ['categorise', 'icon', 'month_review', 'explain', 'draft_entry', 'ask'] });
    expect(calls[1]).toEqual({ action: 'complete', id: categoriseJob(1, 'swiggy').id, result: { results: [{ merchant: 'swiggy', key: 'food', name: 'Swiggy', confidence: 0.9 }] } });
    expect(lines.join('\n')).not.toContain('swiggy');
  });

  it('asks about merchants with the same category list together', async () => {
    const { queue, calls } = fakeQueue([categoriseJob(1, 'swiggy'), categoriseJob(2, 'zomato')]);
    const m = model(() => ({
      results: [
        { merchant: 'swiggy', key: 'food', name: 'Swiggy', confidence: 0.9 },
        { merchant: 'zomato', key: 'food', name: 'Zomato', confidence: 0.9 },
      ],
    }));
    await runOnce(queue, m, () => {});
    expect(m.requests).toBe(1);
    expect(calls.filter((c) => c.action === 'complete').map((c) => c.result)).toEqual([
      { results: [{ merchant: 'swiggy', key: 'food', name: 'Swiggy', confidence: 0.9 }] },
      { results: [{ merchant: 'zomato', key: 'food', name: 'Zomato', confidence: 0.9 }] },
    ]);
  });

  it('reports a bad answer as a failure so the job is retried', async () => {
    const { queue, calls } = fakeQueue([iconJob]);
    const summary = await runOnce(queue, model(() => ({ words: [] })), () => {});
    expect(summary.failed).toBe(1);
    expect(calls[1]).toMatchObject({ action: 'fail', id: iconJob.id });
  });

  it('puts every unanswered job back when no service can answer', async () => {
    const { queue, calls } = fakeQueue([iconJob, categoriseJob(1, 'swiggy')]);
    const summary = await runOnce(
      queue,
      model(() => {
        throw new AllUnavailable(['groq: HTTP 429', 'cloudflare: HTTP 429']);
      }),
      () => {},
    );
    expect(summary).toMatchObject({ claimed: 2, released: 2, exhausted: true, failed: 0 });
    expect(calls.find((c) => c.action === 'release')?.ids).toEqual([iconJob.id, categoriseJob(1, 'swiggy').id]);
    expect(calls.some((c) => c.action === 'fail')).toBe(false);
  });

  it('puts the rest back when time is up', async () => {
    let time = 0;
    const { queue, calls } = fakeQueue([iconJob, categoriseJob(1, 'swiggy')]);
    const m = model((request) => {
      time = 100;
      return request.name === 'icon' ? { words: ['racket'] } : { results: [] };
    });
    const summary = await runOnce(queue, m, () => {}, () => time, 50);
    expect(summary).toMatchObject({ done: 1, released: 1, exhausted: false });
    expect(calls.find((c) => c.action === 'release')?.ids).toEqual([categoriseJob(1, 'swiggy').id]);
  });
});

describe('runUntil', () => {
  it('keeps claiming until the queue is empty', async () => {
    const jobs = Array.from({ length: 25 }, (_, i) => ({ ...iconJob, id: `job-${i}` }));
    const { queue, calls } = fakeQueue(jobs);
    const summary = await runUntil(queue, model(() => ({ words: ['racket'] })), () => {}, Infinity);
    expect(summary).toMatchObject({ claimed: 25, done: 25 });
    expect(calls.filter((c) => c.action === 'claim')).toHaveLength(3);
  });

  it('stops after a batch that found no service', async () => {
    const { queue, calls } = fakeQueue([iconJob, { ...iconJob, id: 'other' }]);
    const summary = await runUntil(
      queue,
      model(() => {
        throw new AllUnavailable([]);
      }),
      () => {},
      Infinity,
    );
    expect(summary.exhausted).toBe(true);
    expect(calls.filter((c) => c.action === 'claim')).toHaveLength(1);
  });
});
