-- The public tables switch day copies: every table v2 has, except short-lived
-- queues, counters and logs, and tables only v2 has.
select string_agg(format('%I', table_name), ',' order by table_name)
from information_schema.tables
where table_schema = 'public'
  and table_type = 'BASE TABLE'
  and table_name not in ('ai_jobs', 'ai_usage', 'app_errors', 'pdf_usage');
