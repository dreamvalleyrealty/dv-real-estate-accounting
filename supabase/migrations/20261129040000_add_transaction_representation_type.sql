alter table public.dv_accounting_transactions
  add column if not exists representation_type text not null default 'SINGLE_REPRESENTATION';

alter table public.dv_accounting_transactions
  drop constraint if exists dv_accounting_transactions_representation_type_check;

alter table public.dv_accounting_transactions
  add constraint dv_accounting_transactions_representation_type_check
  check (representation_type in ('SINGLE_REPRESENTATION','MULTIPLE_REPRESENTATION','SELF_REPRESENTED_PARTY'));