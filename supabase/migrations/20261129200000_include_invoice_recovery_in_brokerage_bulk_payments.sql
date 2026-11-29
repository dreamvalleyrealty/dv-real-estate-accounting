-- Preserve agent invoice deductions as a separate brokerage recovery.
ALTER TABLE public.dv_accounting_brokerage_payment_items
  ADD COLUMN IF NOT EXISTS invoice_recovery_amount numeric(14,2) NOT NULL DEFAULT 0;

DO $migration$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef('public.dv_accounting_issue_brokerage_bulk_payment(uuid[],uuid,text,date)'::regprocedure)
    INTO v_definition;

  v_old := 'ch.cheque_id,ch.agent_share,ch.brokerage_hst_amount,dep.bank_account_id';
  v_new := 'ch.cheque_id,ch.agent_share,ch.brokerage_hst_amount,ch.adjustments,ch.notes,dep.bank_account_id';
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing issued cheque projection.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  v_old := 'select x.id cheque_id,x.agent_share,x.brokerage_hst_amount from public.dv_accounting_commission_cheques x';
  v_new := 'select x.id cheque_id,x.agent_share,x.brokerage_hst_amount,x.adjustments,x.notes from public.dv_accounting_commission_cheques x';
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing issued cheque lateral query.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  IF position('v_invoice_recovery:=' IN v_definition)=0 THEN
    v_old := 'v_item_amount:=round(v_brokerage_amount+v_brokerage_hst+v_admin_fee+v_expense_recovery+v_expense_recovery_hst,2);';
    v_new := 'v_invoice_recovery:=round(case when coalesce(v_commission.notes,'') ilike '%invoice%' then greatest(-coalesce(v_commission.adjustments,0),0) else 0 end,2);' || chr(10) ||
      '  v_item_amount:=round(v_brokerage_amount+v_brokerage_hst+v_admin_fee+v_expense_recovery+v_expense_recovery_hst+v_invoice_recovery,2);';
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing brokerage total calculation.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  IF position('v_invoice_recovery numeric(14,2)' IN v_definition)=0 THEN
    v_old := 'v_expense_recovery_hst numeric(14,2); v_admin_fee numeric(14,2);';
    v_new := 'v_expense_recovery_hst numeric(14,2); v_admin_fee numeric(14,2); v_invoice_recovery numeric(14,2);';
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing function variable declaration.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  v_old := 'trust_transaction_id,brokerage_amount,brokerage_hst_amount,admin_fee_amount,expense_recovery_amount,expense_recovery_hst_amount,total_amount)';
  v_new := 'trust_transaction_id,brokerage_amount,brokerage_hst_amount,admin_fee_amount,expense_recovery_amount,expense_recovery_hst_amount,invoice_recovery_amount,total_amount)';
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing payment item insert columns.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  v_old := 'v_trust_id,v_brokerage_amount,v_brokerage_hst,v_admin_fee,v_expense_recovery,v_expense_recovery_hst,v_item_amount);';
  v_new := 'v_trust_id,v_brokerage_amount,v_brokerage_hst,v_admin_fee,v_expense_recovery,v_expense_recovery_hst,v_invoice_recovery,v_item_amount);';
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing payment item insert values.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  v_old := '''expense_recovery_hst_amount'',v_expense_recovery_hst,''total_amount'',v_item_amount';
  v_new := '''expense_recovery_hst_amount'',v_expense_recovery_hst,''invoice_recovery_amount'',v_invoice_recovery,''total_amount'',v_item_amount';
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Missing response JSON fields.'; END IF;
    v_definition := replace(v_definition,v_old,v_new);
  END IF;

  EXECUTE v_definition;
END
$migration$;
