-- Correct the first recovery pass to honor Tamanna's exact $10,000 fixed allocation.
-- Percentages are normalized to four decimal places for future preparation runs.
DO $repair$
DECLARE
  v_tx public.dv_accounting_transactions%ROWTYPE;
  v_term public.dv_accounting_transaction_commissions%ROWTYPE;
  v_rep record;
  v_calc jsonb;
  v_gross numeric(14,2);
  v_agent_share numeric(14,2);
  v_brokerage_share numeric(14,2);
  v_deductions numeric(14,2);
  v_total_agent_payable numeric(14,2):=0;
  v_fixed_total numeric(14,2);
  v_percent_weight numeric(14,4);
BEGIN
  SELECT * INTO v_tx FROM public.dv_accounting_transactions
  WHERE transaction_number='TR26092901' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TR26092901 not found.'; END IF;
  IF EXISTS (SELECT 1 FROM public.dv_accounting_commissions c WHERE c.transaction_id=v_tx.id AND upper(coalesce(c.status,''))='PAID')
     OR EXISTS (SELECT 1 FROM public.dv_accounting_commission_cheques ch JOIN public.dv_accounting_commissions c ON c.id=ch.commission_id WHERE c.transaction_id=v_tx.id AND upper(coalesce(ch.status,''))='ISSUED') THEN
    RAISE EXCEPTION 'Paid commission or issued cheque found; correction stopped.';
  END IF;
  SELECT * INTO v_term FROM public.dv_accounting_transaction_commissions tc
  WHERE tc.transaction_id=v_tx.id AND tc.side='BUYER'
    AND upper(coalesce(tc.settlement_direction,tc.direction,'RECEIVABLE'))='RECEIVABLE'
    AND tc.amount>0 ORDER BY tc.id LIMIT 1;
  IF v_term.id IS NULL OR v_term.amount<>36875 THEN RAISE EXCEPTION 'Expected $36,875 buyer commission term not found.'; END IF;

  SELECT round(coalesce(sum(r.allocation_amount),0),2),
         coalesce(sum(r.allocation_percent) FILTER (WHERE r.allocation_type<>'AMOUNT'),0)
  INTO v_fixed_total,v_percent_weight
  FROM public.dv_accounting_transaction_representatives r
  WHERE r.transaction_id=v_tx.id AND r.party_side='BUYER';

  IF v_fixed_total>v_term.amount THEN RAISE EXCEPTION 'Fixed allocations exceed commission total.'; END IF;
  IF v_percent_weight<=0 THEN RAISE EXCEPTION 'Expected percentage-based primary agent to receive the fixed-amount remainder.'; END IF;

  FOR v_rep IN
    SELECT r.agent_id,r.party_side,r.allocation_type,r.allocation_amount,r.is_primary
    FROM public.dv_accounting_transaction_representatives r
    WHERE r.transaction_id=v_tx.id AND r.party_side='BUYER'
    ORDER BY r.is_primary DESC,r.created_at,r.id
  LOOP
    IF v_rep.allocation_type='AMOUNT' THEN
      v_gross:=round(v_rep.allocation_amount,2);
    ELSE
      v_gross:=round((v_term.amount-v_fixed_total)*(
        SELECT r.allocation_percent FROM public.dv_accounting_transaction_representatives r
        WHERE r.transaction_id=v_tx.id AND r.agent_id=v_rep.agent_id AND r.party_side='BUYER'
      )/v_percent_weight,2);
    END IF;

    v_calc:=public.dv_accounting_calculate_commission_fees(
      v_rep.agent_id,v_tx.id,v_gross,coalesce(v_tx.transaction_date,v_tx.close_date,current_date)
    );
    v_agent_share:=greatest(round(coalesce((v_calc->>'agent_share')::numeric,0),2),0);
    v_deductions:=round(coalesce((v_calc->>'admin_fee')::numeric,0)+coalesce((v_calc->>'lead_fee')::numeric,0),2);
    IF v_deductions>v_agent_share+0.005 THEN RAISE EXCEPTION 'Fees exceed agent share for %.',v_rep.agent_id; END IF;
    v_brokerage_share:=greatest(round(v_gross-v_agent_share,2),0);
    v_total_agent_payable:=v_total_agent_payable+v_agent_share-v_deductions;

    UPDATE public.dv_accounting_transaction_representatives r
    SET allocation_percent=round(v_gross/v_term.amount*100,4)
    WHERE r.transaction_id=v_tx.id AND r.agent_id=v_rep.agent_id AND r.party_side='BUYER';

    UPDATE public.dv_accounting_commission_allocations a
    SET allocation_percent=round(v_gross/v_term.amount*100,4),
        gross_commission=v_gross,
        brokerage_share=v_brokerage_share,
        agent_share=v_agent_share,
        transaction_deductions=v_deductions,
        calculation_snapshot=jsonb_build_object(
          'side_allocations',jsonb_build_array(jsonb_build_object(
            'represented_side','BUYER','commission_side','BUYER','commission_term_id',v_term.id,
            'allocation_percent',round(v_gross/v_term.amount*100,4),'gross_commission',v_gross)),
          'agent_gross_total',v_gross,'agent_fee_calculation',v_calc,
          'repaired_from_saved_representatives',true,'fixed_amount_honored',true
        ),
        updated_at=now()
    WHERE a.transaction_id=v_tx.id AND a.agent_id=v_rep.agent_id AND a.status='APPROVED';

    UPDATE public.dv_accounting_commissions c
    SET gross_commission=v_gross,brokerage_share=v_brokerage_share,
        agent_share=v_agent_share,status='UNPAID',paid_date=NULL
    WHERE c.transaction_id=v_tx.id AND c.agent_id=v_rep.agent_id
      AND upper(coalesce(c.status,'')) NOT IN ('PAID','VOID');
  END LOOP;

  UPDATE public.dv_accounting_transactions
  SET agent_commission=round(v_total_agent_payable,2),
      commission_approved_agent_payable=round(v_total_agent_payable,2),
      commission_payroll_status='NOT_READY'
  WHERE id=v_tx.id;
END
$repair$;