-- What starts the AI runner (decision 0047).
--
-- - The categorise function starts it straight after queueing.
-- - A month review or icon job a phone queues starts it from here.
-- - A sweep every 5 minutes (pg_cron) starts it while jobs are waiting, for
--   jobs left by a run that hit the free limit or a call that got lost.
--
-- The database calls the runner with pg_net. Its address and secret come from
-- Supabase Vault (docs/setup.md, section 7), so nothing secret is in the repo:
--   ai_runner_url     https://<project-ref>.supabase.co/functions/v1/ai-runner
--   ai_runner_secret  the same value as the AI_RUNNER_SECRET function secret
-- Without them, or without pg_net, nothing is called and nothing breaks.

-- Both extensions exist on Supabase, hosted and local. If one can't be made
-- (another Postgres), the categorise function still starts the runner.
do $$
begin
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'pg_net is not available: the database will not start the AI runner';
end;
$$;

do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
exception when others then
  raise notice 'pg_cron is not available: no 5-minute AI sweep';
end;
$$;

-- Calls the runner when jobs are waiting and no run is under way. Returns
-- whether it called. Never fails: a missing piece means no call.
create function public.kick_ai_runner()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  runner_url text;
  runner_secret text;
begin
  if not exists (select 1 from public.ai_jobs where status = 'queued' and deleted_at is null) then
    return false;
  end if;
  -- A run that claimed a job in the last 30 seconds is still going, and it
  -- keeps claiming until the queue is empty, so it will see the new job.
  if exists (select 1 from public.ai_jobs where status = 'running' and claimed_at > now() - interval '30 seconds') then
    return false;
  end if;
  if to_regnamespace('vault') is null or to_regnamespace('net') is null then
    return false;
  end if;
  select s.decrypted_secret into runner_url from vault.decrypted_secrets s where s.name = 'ai_runner_url';
  select s.decrypted_secret into runner_secret from vault.decrypted_secrets s where s.name = 'ai_runner_secret';
  if runner_url is null or runner_secret is null or runner_url !~ '^https?://' then
    return false;
  end if;
  perform net.http_post(
    url := runner_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Runner-Secret', runner_secret),
    timeout_milliseconds := 5000
  );
  return true;
exception when others then
  return false;
end;
$$;

revoke all on function public.kick_ai_runner() from public, anon, authenticated;
grant execute on function public.kick_ai_runner() to service_role;

-- A phone's month review or icon job: start the runner so the answer comes in seconds.
create function public.kick_ai_runner_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.kick_ai_runner();
  return null;
end;
$$;

revoke all on function public.kick_ai_runner_on_insert() from public, anon, authenticated;

create trigger ai_jobs_kick_runner after insert on public.ai_jobs
for each row when (new.kind <> 'categorise') execute function public.kick_ai_runner_on_insert();

-- The 5-minute sweep. cron.schedule replaces a job of the same name.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ai-runner-sweep', '*/5 * * * *', 'select public.kick_ai_runner()');
  end if;
end;
$$;
