-- Do not infer a representation type for historical trades.
-- New transactions receive SINGLE_REPRESENTATION from the editor's form default.
alter table public.dv_accounting_transactions
  alter column representation_type drop default,
  alter column representation_type drop not null;

update public.dv_accounting_transactions
set representation_type = null
where representation_type = 'SINGLE_REPRESENTATION';