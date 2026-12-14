-- Undoes freeze-v1.sql: gives back exactly the grants it took away.
begin;

do $$
declare g record;
begin
  if to_regclass('switch_day.frozen_grants') is null then
    raise notice 'v1 is not frozen';
    return;
  end if;
  for g in select * from switch_day.frozen_grants loop
    execute format('grant %s on %s %s to %s',
      g.privilege,
      case g.kind when 'function' then 'function' else 'table' end,
      g.name,
      case g.grantee when 'PUBLIC' then 'public' else quote_ident(g.grantee) end);
  end loop;
end $$;

drop schema if exists switch_day cascade;

commit;
