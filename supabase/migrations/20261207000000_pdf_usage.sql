-- Per-user limit on the PDF functions, parse-statement and parse-cas
-- (decision 0045). With open sign-up, one account could otherwise keep the
-- free parser service busy for everyone.
--
-- One row per user per hour, counting PDFs sent to the parser. Rows older
-- than a day are dropped the next time that user sends one, so the table
-- stays small without a scheduled job. Nothing about the PDF is kept: only
-- the hour and the count. Users can read their own rows; only the service
-- role writes them.

create table public.pdf_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  hour timestamptz not null,
  calls integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, hour)
);

create trigger pdf_usage_set_updated_at before insert or update on public.pdf_usage
for each row execute function public.set_updated_at_global();

alter table public.pdf_usage enable row level security;
create policy "Users read their own PDF usage" on public.pdf_usage for select
to authenticated using ((select auth.uid()) = user_id);
revoke all on public.pdf_usage from anon, authenticated;
grant select on public.pdf_usage to authenticated;

-- Counts one PDF for the user this hour and says whether it may go to the
-- parser. Past p_limit the count stays put and the answer is false. One
-- statement, so two PDFs sent at once can't both slip past the limit.
-- Service role only.
create function public.take_pdf_call(p_user_id uuid, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  this_hour timestamptz := date_trunc('hour', now());
  counted integer;
begin
  delete from public.pdf_usage where user_id = p_user_id and hour < now() - interval '1 day';
  insert into public.pdf_usage as u (user_id, hour, calls)
  values (p_user_id, this_hour, 1)
  on conflict (user_id, hour) do update set calls = u.calls + 1
  where u.calls < p_limit
  returning u.calls into counted;
  return counted is not null and counted <= p_limit;
end;
$$;

revoke all on function public.take_pdf_call(uuid, integer) from public, anon, authenticated;
grant execute on function public.take_pdf_call(uuid, integer) to service_role;
