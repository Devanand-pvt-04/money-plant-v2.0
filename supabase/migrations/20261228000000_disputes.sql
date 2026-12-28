-- HOME-7 (decision 0064): fraud rescue. A debit the user says they didn't
-- make stays in the ledger with its category; a dispute row tracks getting
-- the money back: when it was reported, the steps done, the bank's and the
-- 1930/cybercrime portal's reference numbers, and its state. One row per
-- entry; the phone derives the id from the entry. Rows go with their entry.

create table public.disputes (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  reported_at timestamptz not null,
  steps jsonb not null default '{}'::jsonb check (jsonb_typeof(steps) = 'object'),
  bank_ref text check (char_length(bank_ref) <= 100),
  cyber_ref text check (char_length(cyber_ref) <= 100),
  state text not null default 'open' check (state in ('open', 'money_back', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index disputes_user_updated_idx on public.disputes (user_id, updated_at);
create index disputes_transaction_idx on public.disputes (transaction_id);
create trigger disputes_set_updated_at before insert or update on public.disputes
for each row execute function public.set_updated_at();

alter table public.disputes enable row level security;
create policy "Users read their own disputes" on public.disputes for select
to authenticated using ((select auth.uid()) = user_id);
create policy "Users dispute their own entries" on public.disputes for insert
to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))
);
create policy "Users update disputes on their own entries" on public.disputes for update
to authenticated using ((select auth.uid()) = user_id) with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))
);
revoke all on public.disputes from anon;
grant select, insert, update on public.disputes to authenticated;
