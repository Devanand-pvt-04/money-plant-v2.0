-- The hosted AI runner's database side (decision 0047).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(25);

set local session_replication_role = replica;
insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'asha@example.com', 'authenticated', 'authenticated'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'bala@example.com', 'authenticated', 'authenticated');
set local session_replication_role = origin;

-- ---- Only the service role runs the runner's functions ----

select is(has_function_privilege('authenticated', 'public.release_ai_jobs(uuid[])', 'execute'), false, 'a signed-in user cannot release jobs');
select is(has_function_privilege('anon', 'public.kick_ai_runner()', 'execute'), false, 'a signed-out caller cannot start the runner');
select is(has_function_privilege('authenticated', 'public.kick_ai_runner()', 'execute'), false, 'a signed-in user cannot start the runner');
select is(has_function_privilege('service_role', 'public.release_ai_jobs(uuid[])', 'execute'), true, 'the service role releases jobs');

-- ---- Released jobs wait without counting as a try ----

insert into ai_jobs (id, user_id, kind, created_at) values
  ('a9000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'categorise', now() - interval '1 minute');
select is((select count(*)::int from claim_ai_jobs(5, array['categorise'])), 1, 'the runner claims the job');
select is(release_ai_jobs(array['a9000000-0000-4000-8000-000000000001']::uuid[]), 1, 'both models were at their limit: the job is released');
select results_eq(
  $$select status, attempts, claimed_at is null from ai_jobs where id = 'a9000000-0000-4000-8000-000000000001'$$,
  $$values ('queued'::text, 0, true)$$,
  'a released job is queued again with its try given back');

-- ---- Without Vault entries the database calls nothing ----

select is(kick_ai_runner(), false, 'no runner address in Vault: no call');

-- ---- A phone may queue only so many reviews and icons a day ----

create function pg_temp.act_as(p_id uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, anon;

select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000001');
insert into ai_jobs (id, kind, payload) select gen_random_uuid(), 'month_review', '{}'::jsonb from generate_series(1, 10);
select throws_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'month_review')$$,
  'P0001', 'ai_limit', 'the 11th month review in a day is refused');
insert into ai_jobs (id, kind, payload) select gen_random_uuid(), 'icon', '{"name":"Badminton"}'::jsonb from generate_series(1, 30);
select throws_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'icon')$$,
  'P0001', 'ai_limit', 'the 31st icon in a day is refused');

-- AI-3 (decision 0051): a user may ask "What is this charge?" 50 times a day.
insert into ai_jobs (id, kind, payload) select gen_random_uuid(), 'explain', '{}'::jsonb from generate_series(1, 50);
select throws_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'explain')$$,
  'P0001', 'ai_limit', 'the 51st explain in a day is refused');

select pg_temp.act_as('bbbbbbbb-0000-4000-8000-000000000002');
select lives_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'month_review')$$,
  'another user is not held up');

-- The service role (the categorise function) isn't limited by the trigger.
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok(
  $$insert into ai_jobs (id, user_id, kind) select gen_random_uuid(), 'aaaaaaaa-0000-4000-8000-000000000001', 'month_review' from generate_series(1, 3)$$,
  'jobs queued by the server are not limited by the phone limit');

-- An explain the user just asked for isn't held back by a day's 300 categorise jobs.
delete from ai_jobs;
insert into ai_jobs (id, user_id, kind, attempts, claimed_at, status)
select gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000002', 'categorise', 1, now(), 'done' from generate_series(1, 300);
insert into ai_jobs (id, user_id, kind, created_at) values
  ('a9000000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000002', 'categorise', now() - interval '2 minutes'),
  ('a9000000-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000002', 'explain', now() - interval '1 minute');
select results_eq(
  $$select kind from claim_ai_jobs(5, array['categorise', 'explain'])$$,
  $$values ('explain'::text)$$,
  'past the 300 cap, categorise waits but the explain is handed out');
select is(
  (select count(*)::int from ai_jobs where kind = 'explain' and status = 'queued'),
  0, 'the explain is running');

-- ---- AI-1 drafts (decision 0051) ----

select is(has_function_privilege('authenticated', 'public.forget_typed_ai_jobs()', 'execute'), false, 'a signed-in user cannot run the clean-up');

select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000001');
insert into ai_jobs (id, kind, payload) select gen_random_uuid(), 'draft_entry', '{"line":"450 lunch"}'::jsonb from generate_series(1, 30);
select throws_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'draft_entry')$$,
  'P0001', 'ai_limit', 'the 31st typed line in a day is refused');
reset role;
select set_config('request.jwt.claims', '', true);

delete from ai_jobs;
insert into ai_jobs (id, user_id, kind, payload, created_at) values
  ('a9000000-0000-4000-8000-000000000011', 'aaaaaaaa-0000-4000-8000-000000000001', 'categorise', '{}', now() - interval '3 minutes'),
  ('a9000000-0000-4000-8000-000000000012', 'aaaaaaaa-0000-4000-8000-000000000001', 'draft_entry', '{"line":"450 lunch"}', now() - interval '1 minute'),
  ('a9000000-0000-4000-8000-000000000013', 'aaaaaaaa-0000-4000-8000-000000000001', 'draft_entry', '{"line":"old"}', now() - interval '5 minutes');
insert into ai_jobs (id, user_id, kind, payload, result, status, attempts, created_at, finished_at) values
  ('a9000000-0000-4000-8000-000000000014', 'aaaaaaaa-0000-4000-8000-000000000001', 'draft_entry', '{"line":"typed"}', '{"amount":"450"}', 'done', 1, now() - interval '61 minutes', now() - interval '60 minutes');

select results_eq(
  $$select id from claim_ai_jobs(1, array['categorise', 'draft_entry'])$$,
  $$values ('a9000000-0000-4000-8000-000000000012'::uuid)$$,
  'a draft someone is waiting on is handed out before older categorise jobs');
select is((select error from ai_jobs where id = 'a9000000-0000-4000-8000-000000000013'), 'expired', 'a draft nobody claimed in 2 minutes is dropped');
select results_eq(
  $$select payload is null, result is null from ai_jobs where id = 'a9000000-0000-4000-8000-000000000014'$$,
  $$values (true, true)$$,
  'what was typed, and its answer, are cleared after an hour');
select is((select payload is not null from ai_jobs where id = 'a9000000-0000-4000-8000-000000000011'), true, 'other jobs keep their payload');

-- ---- AI-2 questions (decision 0051) ----

delete from ai_jobs;
select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000001');
insert into ai_jobs (id, kind, payload) select gen_random_uuid(), 'ask', '{"question":"food last month"}'::jsonb from generate_series(1, 30);
select throws_ok(
  $$insert into ai_jobs (id, kind) values (gen_random_uuid(), 'ask')$$,
  'P0001', 'ai_limit', 'the 31st question in a day is refused');
reset role;
select set_config('request.jwt.claims', '', true);

delete from ai_jobs;
insert into ai_jobs (id, user_id, kind, payload, created_at) values
  ('a9000000-0000-4000-8000-000000000021', 'aaaaaaaa-0000-4000-8000-000000000001', 'categorise', '{}', now() - interval '3 minutes'),
  ('a9000000-0000-4000-8000-000000000022', 'aaaaaaaa-0000-4000-8000-000000000001', 'ask', '{"question":"swiggy since diwali"}', now() - interval '1 minute'),
  ('a9000000-0000-4000-8000-000000000023', 'aaaaaaaa-0000-4000-8000-000000000001', 'ask', '{"question":"old"}', now() - interval '5 minutes');
insert into ai_jobs (id, user_id, kind, payload, result, status, attempts, created_at, finished_at) values
  ('a9000000-0000-4000-8000-000000000024', 'aaaaaaaa-0000-4000-8000-000000000001', 'ask', '{"question":"asked"}', '{"answerable":true}', 'done', 1, now() - interval '61 minutes', now() - interval '60 minutes');

select results_eq(
  $$select id from claim_ai_jobs(1, array['categorise', 'ask'])$$,
  $$values ('a9000000-0000-4000-8000-000000000022'::uuid)$$,
  'a question someone is waiting on is handed out before older categorise jobs');
select is((select error from ai_jobs where id = 'a9000000-0000-4000-8000-000000000023'), 'expired', 'a question nobody claimed in 2 minutes is dropped');
select results_eq(
  $$select payload is null, result is null from ai_jobs where id = 'a9000000-0000-4000-8000-000000000024'$$,
  $$values (true, true)$$,
  'a question, and its answer, are cleared after an hour');

select * from finish();
rollback;
