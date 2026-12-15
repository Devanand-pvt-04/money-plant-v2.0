-- Decision 0054: the SIP day comes from the bank, and SIP orders can be
-- confirmed (NW-3).
-- holdings.sip_user_set marks a SIP day and amount the user set (or a SIP
-- they stopped), which a later CAS import keeps.
-- sip_confirmations holds what the user confirmed about one payment into a
-- fund after its CAS: the NAV day it was priced at and, if they have it, the
-- exact units allotted. One row per payment; the phone derives the id from
-- the entry. Rows go with their entry or fund account.

alter table public.holdings add column sip_user_set boolean not null default false;

create table public.sip_confirmations (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  nav_date date not null,
  -- 12.3410 units is 123410; null when only the NAV day was confirmed.
  units_e4 bigint check (units_e4 > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index sip_confirmations_user_updated_idx on public.sip_confirmations (user_id, updated_at);
create index sip_confirmations_transaction_idx on public.sip_confirmations (transaction_id);
create index sip_confirmations_account_idx on public.sip_confirmations (account_id);
create trigger sip_confirmations_set_updated_at before insert or update on public.sip_confirmations
for each row execute function public.set_updated_at();

alter table public.sip_confirmations enable row level security;
create policy "Users read their own SIP confirmations" on public.sip_confirmations for select
to authenticated using ((select auth.uid()) = user_id);
create policy "Users confirm SIP orders on their own entries and funds" on public.sip_confirmations for insert
to authenticated with check (
  (select auth.uid()) = user_id
  and public.owns_accounts(array[account_id])
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))
);
create policy "Users update SIP confirmations on their own entries and funds" on public.sip_confirmations for update
to authenticated using ((select auth.uid()) = user_id) with check (
  (select auth.uid()) = user_id
  and public.owns_accounts(array[account_id])
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))
);
revoke all on public.sip_confirmations from anon;
grant select, insert, update on public.sip_confirmations to authenticated;
