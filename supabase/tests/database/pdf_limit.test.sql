-- The per-user limit on the PDF functions (decision 0045).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(6);

set local session_replication_role = replica;
insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'asha@example.com', 'authenticated', 'authenticated'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'bala@example.com', 'authenticated', 'authenticated');
set local session_replication_role = origin;

-- Asha sends three PDFs with a limit of three, then a fourth.
select is(
  (select array_agg(take_pdf_call('aaaaaaaa-0000-4000-8000-000000000001', 3))::text from generate_series(1, 3)),
  '{t,t,t}', 'PDFs up to the limit go through');
select is(take_pdf_call('aaaaaaaa-0000-4000-8000-000000000001', 3), false, 'the next one this hour is refused');
select is((select calls from pdf_usage where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 3, 'a refused PDF is not counted');

select is(take_pdf_call('bbbbbbbb-0000-4000-8000-000000000002', 3), true, 'another user is not held up');

-- An hour later the count starts again, and rows older than a day are dropped.
update pdf_usage set hour = hour - interval '2 days' where user_id = 'aaaaaaaa-0000-4000-8000-000000000001';
select is(take_pdf_call('aaaaaaaa-0000-4000-8000-000000000001', 3), true, 'a new hour starts a new count');
select is((select count(*)::int from pdf_usage where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1, 'rows older than a day are dropped');

select * from finish();
rollback;
