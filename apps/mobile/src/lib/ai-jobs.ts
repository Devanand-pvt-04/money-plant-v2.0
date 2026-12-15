import { supabase } from './supabase';

type JobRow<T> = { status: string; result: T | null };

async function readJob<T>(id: string): Promise<JobRow<T> | null> {
  const { data, error } = await supabase.from('ai_jobs').select('status, result').eq('id', id).maybeSingle();
  return error ? null : (data as JobRow<T> | null);
}

/**
 * Waits for one AI job the user is waiting on (AI-1, AI-3; decision 0051)
 * over Realtime, for at most `timeoutMs`. Returns the checked answer, or null
 * when the job failed or no answer came in time: the caller then falls back
 * to its manual way (AI-0).
 */
export function waitForJob<T>(id: string, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (row: JobRow<T> | null) => {
      if (finished || !row || row.status === 'queued' || row.status === 'running') return;
      finished = true;
      clearTimeout(timer);
      clearInterval(poll);
      void supabase.removeChannel(channel);
      resolve(row.status === 'done' ? row.result : null);
    };
    const channel = supabase
      .channel(`ai-job:${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ai_jobs', filter: `id=eq.${id}` }, (change) => finish(change.new as JobRow<T>))
      .subscribe();
    // Realtime can miss an update while it connects; a slower look catches it.
    const poll = setInterval(() => void readJob<T>(id).then(finish), Math.min(5_000, Math.max(2_000, timeoutMs / 4)));
    const timer = setTimeout(() => {
      void readJob<T>(id).then((row) => {
        if (!finished) finish(row && (row.status === 'done' || row.status === 'failed') ? row : { status: 'failed', result: null });
      });
    }, timeoutMs);
  });
}
