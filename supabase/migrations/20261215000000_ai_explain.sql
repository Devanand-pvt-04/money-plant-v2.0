-- "What is this charge?" (AI-3, decision 0051).
--
-- The phone queues an explain job for one entry's payee when the user asks.
-- The job carries what a categorise job carries for that payee. It starts
-- the runner like a month review (20261210000001_ai_runner_kick.sql), so the
-- answer comes in seconds.
--
-- Limits: a user may queue 50 explains a day. They are asked for one at a
-- time by a person, so they don't count toward the 300-a-day cap on
-- categorise and icon jobs (20261123000000_ai_daily_cap.sql), which keeps a
-- big import from blocking a question the user just asked.

alter table public.ai_jobs drop constraint ai_jobs_kind_check;
alter table public.ai_jobs add constraint ai_jobs_kind_check
  check (kind in ('categorise', 'month_review', 'icon', 'explain'));

drop policy "Users queue their own AI jobs" on public.ai_jobs;
-- Phones queue their own month reviews, icon suggestions and explains; categorise jobs come from the categorise function.
create policy "Users queue their own AI jobs" on public.ai_jobs for insert
to authenticated with check (
  (select auth.uid()) = user_id and status = 'queued' and attempts = 0 and result is null
  and kind in ('month_review', 'icon', 'explain')
);

-- Same as 20261210000000_ai_runner.sql, with explains at 50 a day.
create or replace function public.limit_ai_jobs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  per_day integer := case new.kind when 'month_review' then 10 when 'icon' then 30 when 'explain' then 50 end;
begin
  -- The service role (edge functions) isn't limited here; the daily cap in claim_ai_jobs holds it.
  if per_day is null or (select auth.uid()) is null then
    return new;
  end if;
  if (select count(*) from public.ai_jobs j
      where j.user_id = new.user_id and j.kind = new.kind and j.created_at > now() - interval '1 day') >= per_day then
    raise exception 'ai_limit' using errcode = 'P0001', hint = 'Too many AI requests today. Try again tomorrow.';
  end if;
  return new;
end;
$$;

revoke all on function public.limit_ai_jobs() from public, anon, authenticated;

-- Same as 20261123000000_ai_daily_cap.sql, with explains left out of the
-- 300-a-day cap like month reviews (their own limit is above).
create or replace function public.claim_ai_jobs(p_limit integer, p_kinds text[])
returns setof public.ai_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata';
  daily_cap constant integer := 300;
begin
  update public.ai_jobs
  set status = case when attempts >= 2 then 'failed' else 'queued' end,
      error = 'timed out',
      claimed_at = null,
      finished_at = case when attempts >= 2 then now() end
  where status = 'running' and claimed_at < now() - interval '10 minutes';

  update public.ai_jobs set deleted_at = now(), error = 'expired'
  where status = 'queued' and kind = 'categorise' and deleted_at is null and created_at < now() - interval '30 days';

  update public.ai_jobs set payload = null
  where status in ('done', 'failed') and payload is not null and finished_at < now() - interval '30 days';

  return query
  with used as (
    select u.user_id, count(*) as n
    from public.ai_jobs u
    where u.kind not in ('month_review', 'explain') and u.attempts > 0 and coalesce(u.claimed_at, u.finished_at) >= day_start
    group by u.user_id
  )
  update public.ai_jobs j set status = 'running', attempts = j.attempts + 1, claimed_at = now()
  where j.id in (
    select q.id from public.ai_jobs q
    where q.status = 'queued' and q.deleted_at is null and q.kind = any (p_kinds)
      and (q.kind in ('month_review', 'explain') or coalesce((select used.n from used where used.user_id = q.user_id), 0) < daily_cap)
    order by q.created_at
    limit greatest(1, least(p_limit, 20))
    for update skip locked
  )
  returning j.*;
end;
$$;

revoke all on function public.claim_ai_jobs(integer, text[]) from public, anon, authenticated;
grant execute on function public.claim_ai_jobs(integer, text[]) to service_role;

-- The phone waits for its explain answer over Realtime. Row-level security
-- ("Users read their own AI jobs") decides which rows' changes a user is sent.
alter publication supabase_realtime add table public.ai_jobs;
