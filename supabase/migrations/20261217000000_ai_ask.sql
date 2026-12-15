-- "Ask your money" (AI-2, decision 0051).
--
-- The phone queues an ask job holding a question the user typed, with their
-- people and accounts already replaced by placeholders. The answer is a query
-- in a fixed shape that the phone runs on its own ledger. As with typed
-- drafts (20261216000000_ai_draft.sql):
-- - a user may ask 30 questions a day, outside the 300 cap;
-- - a question nobody claimed within 2 minutes is dropped, since the phone
--   has stopped waiting for it;
-- - the question and its answer are cleared an hour after the job was made
--   at the latest (forget_typed_ai_jobs, run by every claim and by the
--   pg_cron job 'ai-forget-typed' every 10 minutes).

alter table public.ai_jobs drop constraint ai_jobs_kind_check;
alter table public.ai_jobs add constraint ai_jobs_kind_check
  check (kind in ('categorise', 'month_review', 'icon', 'explain', 'draft_entry', 'ask'));

drop policy "Users queue their own AI jobs" on public.ai_jobs;
-- Phones queue their own month reviews, icon suggestions, explains, drafts and questions; categorise jobs come from the categorise function.
create policy "Users queue their own AI jobs" on public.ai_jobs for insert
to authenticated with check (
  (select auth.uid()) = user_id and status = 'queued' and attempts = 0 and result is null
  and kind in ('month_review', 'icon', 'explain', 'draft_entry', 'ask')
);

-- Same as 20261216000000_ai_draft.sql, with questions at 30 a day.
create or replace function public.limit_ai_jobs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  per_day integer := case new.kind when 'month_review' then 10 when 'icon' then 30 when 'explain' then 50 when 'draft_entry' then 30 when 'ask' then 30 end;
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

-- Same as 20261216000000_ai_draft.sql, for questions too.
create or replace function public.forget_typed_ai_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleared integer;
begin
  update public.ai_jobs set deleted_at = now(), error = 'expired'
  where kind in ('draft_entry', 'ask') and status = 'queued' and deleted_at is null and created_at < now() - interval '2 minutes';

  update public.ai_jobs set payload = null, result = null
  where kind in ('draft_entry', 'ask') and created_at < now() - interval '1 hour' and (payload is not null or result is not null);
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

revoke all on function public.forget_typed_ai_jobs() from public, anon, authenticated;
grant execute on function public.forget_typed_ai_jobs() to service_role;

-- Same as 20261216000000_ai_draft.sql, with questions outside the 300 cap
-- and handed out first, like drafts.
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
  perform public.forget_typed_ai_jobs();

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
    where u.kind not in ('month_review', 'explain', 'draft_entry', 'ask') and u.attempts > 0 and coalesce(u.claimed_at, u.finished_at) >= day_start
    group by u.user_id
  )
  update public.ai_jobs j set status = 'running', attempts = j.attempts + 1, claimed_at = now()
  where j.id in (
    select q.id from public.ai_jobs q
    where q.status = 'queued' and q.deleted_at is null and q.kind = any (p_kinds)
      and (q.kind in ('month_review', 'explain', 'draft_entry', 'ask') or coalesce((select used.n from used where used.user_id = q.user_id), 0) < daily_cap)
    -- A person is waiting on a draft, a question or an explain: those go first.
    order by (q.kind in ('draft_entry', 'ask', 'explain')) desc, q.created_at
    limit greatest(1, least(p_limit, 20))
    for update skip locked
  )
  returning j.*;
end;
$$;

revoke all on function public.claim_ai_jobs(integer, text[]) from public, anon, authenticated;
grant execute on function public.claim_ai_jobs(integer, text[]) to service_role;
