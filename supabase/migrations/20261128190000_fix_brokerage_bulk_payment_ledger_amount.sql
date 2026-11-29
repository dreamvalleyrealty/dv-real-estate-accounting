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
  v_liability_old text := 'from public.dv_accounting_trust_liabilities l' || chr(10) || '  where l.company_id=v_commission.company_id' || chr(10) || '   and l.transaction_id=v_commission.transaction_id' || chr(10) || '   and l.trust_account_type=''COMMISSION_TRUST'';';
  v_ledger_new text := 'from public.dv_accounting_trust_transactions l' || chr(10) || '  where l.company_id=v_commission.company_id' || chr(10) || '   and l.transaction_id=v_commission.transaction_id' || chr(10) || '   and l.trust_account_type=''COMMISSION_TRUST''' || chr(10) || '   and l.status=''POSTED'';';
  v_available_old text := 'from public.dv_accounting_trust_liabilities l' || chr(10) || '  where l.company_id=v_commission.company_id and l.trust_account_type=''COMMISSION_TRUST''' || chr(10) || '   and coalesce(l.client_name,'''')=coalesce(v_commission.client_name,'''')' || chr(10) || '   and coalesce(l.matter,'''')=coalesce(v_commission.matter,'''');';
  v_available_new text := 'from public.dv_accounting_trust_transactions l' || chr(10) || '  where l.company_id=v_commission.company_id and l.trust_account_type=''COMMISSION_TRUST''' || chr(10) || '   and l.status=''POSTED''' || chr(10) || '   and coalesce(l.client_name,'''')=coalesce(v_commission.client_name,'''')' || chr(10) || '   and coalesce(l.matter,'''')=coalesce(v_commission.matter,'''');';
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
    || '  -- Transfer exactly the remaining posted Commission Trust liability. Do not reconstruct it from cheque fields or charges.' || chr(10)
    || '  v_brokerage_amount:=0;' || chr(10)
    || '  v_brokerage_hst:=0;' || chr(10)
    || '  v_admin_fee:=0;' || chr(10)
    || '  v_expense_recovery:=0;' || chr(10)
    || '  v_expense_recovery_hst:=0;' || chr(10)
    || '  v_invoice_recovery:=0;' || chr(10)
    || '  v_item_amount:=round(coalesce(v_remaining_balance,0),2);' || chr(10)
    || substr(v_definition,v_end);

  if position(v_insert_old in v_definition)=0
     or position(v_values_old in v_definition)=0
     or position(v_json_old in v_definition)=0 then
    raise exception 'The brokerage payment insert/result shape has changed; refusing to apply an unsafe replacement.';
  end if;

  v_definition := replace(v_definition,v_insert_old,v_insert_new);
  v_definition := replace(v_definition,v_values_old,v_values_new);
  v_definition := replace(v_definition,v_json_old,v_json_new);
  if position(v_liability_old in v_definition)=0 or position(v_available_old in v_definition)=0 then
    raise exception 'Expected trust-liability queries were not found; refusing unsafe replacement.';
  end if;
  v_definition := replace(v_definition,
    'select round(coalesce(sum(case when l.direction=''RECEIVABLE'' then l.amount else -l.amount end),0),2)' || chr(10) ||
    '   into v_remaining_balance' || chr(10) ||
    '  from public.dv_accounting_trust_liabilities l' || chr(10) ||
    '  where l.company_id=v_commission.company_id' || chr(10) ||
    '   and l.transaction_id=v_commission.transaction_id' || chr(10) ||
    '   and l.trust_account_type=''COMMISSION_TRUST'';',
    'select round(coalesce(sum(case when l.direction=''DEPOSIT'' then l.amount when l.direction=''DISBURSEMENT'' then -l.amount else 0 end),0),2)' || chr(10) ||
    '   into v_remaining_balance' || chr(10) || '  ' || v_ledger_new);
  v_definition := replace(v_definition,
    'select coalesce(sum(case when l.direction=''RECEIVABLE'' then l.amount else -l.amount end),0)' || chr(10) ||
    '   into v_available_liability' || chr(10) || '  ' || v_available_old,
    'select coalesce(sum(case when l.direction=''DEPOSIT'' then l.amount when l.direction=''DISBURSEMENT'' then -l.amount else 0 end),0)' || chr(10) ||
    '   into v_available_liability' || chr(10) || '  ' || v_available_new);
  execute v_definition;
end
$migration$;
