-- Prints a report of counts and fingerprints, never row contents. Run against
-- v1 and v2 after the copy: the two reports must be the same.
-- psql variable :tables is the comma-separated list from tables.sql.
\pset format unaligned
\pset tuples_only on
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set extra_float_digits = 1;

select 'auth.users rows ' || count(*) from auth.users;
select 'auth.identities rows ' || count(*) from auth.identities;

-- Rows and a fingerprint of every row's values, per public table.
select format('public.%s rows %s fingerprint %s', t,
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format(
    'select md5(coalesce(string_agg(r::text, %L order by r::text), %L)) as h from public.%I r', ',', '', t),
    false, true, '')))[1]::text)
from unnest(string_to_array(:'tables', ',')) as t
order by t;

-- Every account's balance per currency, as the sum of its postings.
select 'balances fingerprint ' || md5(coalesce(string_agg(
  account_id::text || ':' || currency || ':' || total::text, ',' order by account_id, currency), ''))
from (
  select account_id, currency, sum(amount_paise) as total
  from public.postings where deleted_at is null group by 1, 2
) b;

-- Should be 0 in both: transactions whose postings don't sum to zero per currency.
select 'unbalanced transactions ' || count(*)
from (
  select transaction_id from public.postings where deleted_at is null
  group by transaction_id, currency having sum(amount_paise) <> 0
) u;

-- Should be 0 in both: transactions with no source.
select 'transactions without a source ' || count(*)
from public.transactions t
where t.deleted_at is null
  and not exists (select 1 from public.sources s where s.transaction_id = t.id and s.deleted_at is null);
