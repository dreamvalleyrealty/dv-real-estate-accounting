-- Use the posted Commission Trust ledger as the single source of truth for brokerage transfers.
-- Keep the transfer amount separate from brokerage/HST/fee classifications.
alter table public.dv_accounting_brokerage_payment_items
  add column if not exists ledger_transfer_amount numeric(14,2);

do $migration$
declare
  v_definition text;
  v_start integer;
  v_end integer;
  v_insert_old text := 'trust_transaction_id,brokerage_amount,brokerage_hst_amount,admin_fee_amount,expense_recovery_amount,expense_recovery_hst_amount,invoice_recovery_amount,total_amount';
  v_insert_new text := 'trust_transaction_id,brokerage_amount,brokerage_hst_amount,admin_fee_amount,expense_recovery_amount,expense_recovery_hst_amount,invoice_recovery_amount,ledger_transfer_amount,total_amount';
  v_values_old text := 'v_trust_id,v_brokerage_amount,v_brokerage_hst,v_admin_fee,v_expense_recovery,v_expense_recovery_hst,v_invoice_recovery,v_item_amount';
  v_values_new text := 'v_trust_id,v_brokerage_amount,v_brokerage_hst,v_admin_fee,v_expense_recovery,v_expense_recovery_hst,v_invoice_recovery,v_item_amount,v_item_amount';
  v_json_old text := '''brokerage_amount'',v_brokerage_amount,''brokerage_hst_amount'',v_brokerage_hst';
  v_json_new text := '''brokerage_amount'',v_brokerage_amount,''brokerage_hst_amount'',v_brokerage_hst,''ledger_transfer_amount'',v_item_amount';
begin
  select pg_get_functiondef(p.oid)
    into v_definition
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public'
    and p.proname='dv_accounting_issue_brokerage_bulk_payment'
    and pg_get_function_identity_arguments(p.oid)='p_commission_ids uuid[], p_operating_account_id uuid, p_payment_reference text, p_payment_date date';

  if v_definition is null then
    raise exception 'Could not find dv_accounting_issue_brokerage_bulk_payment function.';
  end if;

  v_start := strpos(v_definition, '  v_brokerage_hst:=');
  v_end := v_start + strpos(substr(v_definition, v_start), '  select coalesce(sum(case when l.direction=') - 1;
  if v_start=0 or v_end=0 then
    raise exception 'The brokerage payment function has changed; refusing to apply an unsafe replacement.';
  end if;

  v_definition := substr(v_definition,1,v_start-1)
    || '  -- Transfer exactly the remaining posted Commission Trust liability. Do not reconstruct it from cheque fields or charges.\n'
    || '  v_brokerage_amount:=0;\n'
    || '  v_brokerage_hst:=0;\n'
    || '  v_admin_fee:=0;\n'
    || '  v_expense_recovery:=0;\n'
    || '  v_expense_recovery_hst:=0;\n'
    || '  v_invoice_recovery:=0;\n'
    || '  v_item_amount:=round(coalesce(v_remaining_balance,0),2);\n'
    || substr(v_definition,v_end);

  if position(v_insert_old in v_definition)=0
     or position(v_values_old in v_definition)=0
     or position(v_json_old in v_definition)=0 then
    raise exception 'The brokerage payment insert/result shape has changed; refusing to apply an unsafe replacement.';
  end if;

  v_definition := replace(v_definition,v_insert_old,v_insert_new);
  v_definition := replace(v_definition,v_values_old,v_values_new);
  v_definition := replace(v_definition,v_json_old,v_json_new);
  execute v_definition;
end
$migration$;
