-- Allow each side representative to be allocated by percentage or fixed commission amount.
-- allocation_percent remains the normalized value used by existing payroll calculations.
begin;

alter table public.dv_accounting_transaction_representatives
  add column if not exists allocation_type text not null default 'PERCENT',
  add column if not exists allocation_amount numeric(14,2);

alter table public.dv_accounting_transaction_representatives
  drop constraint if exists dv_accounting_transaction_representatives_allocation_type_check;

alter table public.dv_accounting_transaction_representatives
  add constraint dv_accounting_transaction_representatives_allocation_type_check
  check (allocation_type in ('PERCENT', 'AMOUNT'));

alter table public.dv_accounting_transaction_representatives
  drop constraint if exists dv_accounting_transaction_representatives_allocation_amount_check;

alter table public.dv_accounting_transaction_representatives
  add constraint dv_accounting_transaction_representatives_allocation_amount_check
  check (allocation_amount is null or allocation_amount >= 0);

commit;