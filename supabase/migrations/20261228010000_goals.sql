-- BUD-7 (decision 0064): goals ("Goa trip 40,000 by March") and yearly costs
-- ("Car insurance 18,000 every August"), and the money set aside for them.
-- A goal linked to an account counts that account's balance; otherwise its
-- set-aside rows add up its progress, a negative row recording money used.
-- Set-asides only label money: nothing moves.

create table public.goals (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('goal', 'yearly')),
  target_paise bigint not null check (target_paise > 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  due_on date,
  due_month smallint check (due_month between 1 and 12),
  due_day smallint check (due_day between 1 and 31),
  account_id uuid references public.accounts (id) on delete set null,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((kind = 'goal' and due_on is not null) or (kind = 'yearly' and due_month is not null))
);

create index goals_user_updated_idx on public.goals (user_id, updated_at);
create index goals_account_idx on public.goals (account_id);
create trigger goals_set_updated_at before insert or update on public.goals
for each row execute function public.set_updated_at();

alter table public.goals enable row level security;
create policy "Users read their own goals" on public.goals for select
to authenticated using ((select auth.uid()) = user_id);
create policy "Users create goals on their own accounts" on public.goals for insert
to authenticated with check ((select auth.uid()) = user_id and public.owns_accounts(array[account_id]));
create policy "Users update their own goals" on public.goals for update
to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id and public.owns_accounts(array[account_id]));
revoke all on public.goals from anon;
grant select, insert, update on public.goals to authenticated;

create table public.goal_asides (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  goal_id uuid not null references public.goals (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  amount_paise bigint not null check (amount_paise <> 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index goal_asides_user_updated_idx on public.goal_asides (user_id, updated_at);
create index goal_asides_goal_idx on public.goal_asides (goal_id);
create trigger goal_asides_set_updated_at before insert or update on public.goal_asides
for each row execute function public.set_updated_at();

alter table public.goal_asides enable row level security;
create policy "Users read their own set-asides" on public.goal_asides for select
to authenticated using ((select auth.uid()) = user_id);
create policy "Users set aside for their own goals" on public.goal_asides for insert
to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.goals g where g.id = goal_id and g.user_id = (select auth.uid()))
);
create policy "Users update set-asides on their own goals" on public.goal_asides for update
to authenticated using ((select auth.uid()) = user_id) with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.goals g where g.id = goal_id and g.user_id = (select auth.uid()))
);
revoke all on public.goal_asides from anon;
grant select, insert, update on public.goal_asides to authenticated;

-- Clearing my data (ACC-7) takes goals and set-asides too.
create or replace function public.clear_my_data()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  -- What friends can see becomes an empty, deleted row.
  update public.iou_payments p set deleted_at = coalesce(p.deleted_at, now()), transaction_id = null
  where p.user_id = me
    and exists (select 1 from public.ious i where i.id = p.iou_id and (i.user_id <> me or i.counterparty_email is not null));
  update public.ious set
    deleted_at = coalesce(deleted_at, now()),
    reason = null,
    owner_name = null,
    owner_vpa = null,
    transaction_id = null
  where user_id = me and counterparty_email is not null;
  update public.shared_items set
    deleted_at = coalesce(deleted_at, now()),
    reason = null,
    category_name = null
  where user_id = me;
  update public.accounts a set
    deleted_at = coalesce(a.deleted_at, now()),
    name = 'Removed',
    vpa = null,
    email = null,
    extra_vpas = '{}',
    phone = null
  where a.user_id = me
    and exists (select 1 from public.ious i where i.person_account_id = a.id and i.user_id = me);

  -- Friends' IOUs shared with this user: take this user's side off.
  update public.ious set
    counterparty_user_id = null,
    counterparty_person_account_id = null,
    counterparty_transaction_id = null,
    counterparty_vpa = null,
    confirmed_at = null,
    declined_at = null
  where counterparty_user_id = me and user_id <> me;

  -- Everything else goes. Postings and sources cascade from transactions.
  delete from public.item_links where user_id = me;
  delete from public.person_identifiers where user_id = me;
  delete from public.balance_anchors where user_id = me;
  delete from public.transactions where user_id = me;
  delete from public.rules where user_id = me;
  delete from public.budget_carries where user_id = me;
  delete from public.budgets where user_id = me;
  delete from public.recurring where user_id = me;
  -- BUD-7 (decision 0064): goals and their set-asides.
  delete from public.goal_asides where user_id = me;
  delete from public.goals where user_id = me;
  delete from public.split_groups where user_id = me;
  delete from public.ious where user_id = me and counterparty_email is null;
  delete from public.accounts a
  where a.user_id = me
    and not exists (select 1 from public.ious i where i.person_account_id = a.id);
  delete from public.account_types where user_id = me;
  delete from public.ai_usage where user_id = me;

  return now();
end;
$$;


revoke all on function public.clear_my_data() from public, anon;
grant execute on function public.clear_my_data() to authenticated;
