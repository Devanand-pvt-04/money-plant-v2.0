-- The hosted AI runner (decision 0047).
--
-- The queue, claim, complete and fail functions from 20261104000000_ai_jobs.sql
-- and the daily cap from 20261123000000_ai_daily_cap.sql stay as they are. The
-- runner adds two things:
-- - release_ai_jobs: when Groq and Cloudflare have both used up their free
--   allowance, the jobs the runner claimed go back to the queue without
--   counting as a try, so they wait instead of failing.
-- - a limit on the jobs a phone may queue itself: with open sign-up, one
--   account can't use up the shared free allowance with month reviews or icon
--   suggestions. Categorise jobs come only from the categorise function, which
--   queues one per merchant across all users and is held by the daily cap.

create index ai_jobs_user_created_idx on public.ai_jobs (user_id, kind, created_at);

-- Service role only: the runner hands back jobs it claimed but couldn't run.
create function public.release_ai_jobs(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  released integer;
begin
  update public.ai_jobs
  set status = 'queued', attempts = greatest(attempts - 1, 0), claimed_at = null
  where id = any (p_ids) and status = 'running';
  get diagnostics released = row_count;
  return released;
end;
$$;

revoke all on function public.release_ai_jobs(uuid[]) from public, anon, authenticated;
grant execute on function public.release_ai_jobs(uuid[]) to service_role;

-- Month reviews and icon suggestions a signed-in user may queue in a day. A
-- review is asked for again only when its numbers change, and an icon only for
-- a new category, so these leave plenty of room.
create function public.limit_ai_jobs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  per_day integer := case new.kind when 'month_review' then 10 when 'icon' then 30 end;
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

create trigger ai_jobs_limit before insert on public.ai_jobs
for each row execute function public.limit_ai_jobs();
