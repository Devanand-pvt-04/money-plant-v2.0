-- Decision 0057: the user decides which entry paid a recurring payment.
-- recurring.not_paid_by lists entries the user said didn't pay it, so the
-- phone's matching never takes them again. No foreign key, like
-- last_transaction_id: an entry may reach the server after this row.
-- An entry that took its category from the recurring payment it paid says so
-- with category_reason 'recurring'.

alter table public.recurring
  add column not_paid_by uuid[] not null default '{}' check (cardinality(not_paid_by) <= 500);

alter table public.transactions drop constraint if exists transactions_category_reason_check;
alter table public.transactions
  add constraint transactions_category_reason_check
  check (category_reason in ('rule', 'pattern', 'dictionary', 'ai', 'user', 'refund', 'recurring'));
