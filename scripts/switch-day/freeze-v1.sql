-- Switch day, step 2: stop signed-in users writing to v1, so nothing entered
-- in v1 after the copy is lost. Reads keep working. Edge functions (service
-- role) are untouched. thaw-v1.sql undoes it exactly, from the grants saved here.
begin;

create schema if not exists switch_day;
revoke all on schema switch_day from public, anon, authenticated;

create table if not exists switch_day.frozen_grants (
  kind text not null,       -- 'table' or 'function'
  name text not null,       -- regclass or regprocedure text
  privilege text not null,
  grantee text not null,    -- a role name, or PUBLIC
  primary key (kind, name, privilege, grantee)
);

-- Writes on every public table.
insert into switch_day.frozen_grants
select 'table', format('%I.%I', table_schema, table_name), privilege_type, grantee
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('authenticated', 'anon', 'PUBLIC')
  and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
on conflict do nothing;

-- Security definer functions that write. They run as their owner, so taking
-- table grants away doesn't stop them; taking away EXECUTE does.
insert into switch_day.frozen_grants
select 'function', p.oid::regprocedure::text, 'EXECUTE',
       case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
where n.nspname = 'public'
  and p.prosecdef
  and p.proname in ('record_ai_usage', 'queue_categorise_jobs', 'clear_my_data',
                    'respond_friend_link', 'unlink_friend', 'invite_friend',
                    'answer_shared_item', 'attach_items_to_friend')
  and a.privilege_type = 'EXECUTE'
  and (a.grantee = 0 or a.grantee::regrole::text in ('authenticated', 'anon'))
on conflict do nothing;

do $$
declare g record;
begin
  for g in select * from switch_day.frozen_grants loop
    execute format('revoke %s on %s %s from %s',
      g.privilege,
      case g.kind when 'function' then 'function' else 'table' end,
      g.name,
      case g.grantee when 'PUBLIC' then 'public' else quote_ident(g.grantee) end);
  end loop;
end $$;

select 'v1 frozen: ' || count(*) || ' grants taken away' from switch_day.frozen_grants;

commit;
