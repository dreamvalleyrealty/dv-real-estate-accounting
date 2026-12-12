-- Repair TR26092901: the representation rows were saved after the trade had
-- already been closed, so the close workflow had created only the legacy
-- primary-agent commission row. Rebuild approved allocations and pending
-- commission rows from the saved buyer-side representatives.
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
  v_commission_id uuid;
  v_total_agent_payable numeric(14,2) := 0;
  v_rep_count integer;
  v_percent_total numeric(12,4);
  v_existing_count integer;
BEGIN
  SELECT * INTO v_tx
  FROM public.dv_accounting_transactions
  WHERE transaction_number = 'TR26092901'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TR26092901 was not found; repair stopped.';
  END IF;

  IF v_tx.status <> 'CLOSED'
     OR NOT coalesce(v_tx.commission_approved, false)
     OR v_tx.commission_payroll_status <> 'NOT_READY' THEN
    RAISE EXCEPTION 'TR26092901 is not in the expected closed / approved / NOT_READY state; repair stopped.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.dv_accounting_commissions c
    WHERE c.transaction_id = v_tx.id
      AND upper(coalesce(c.status, '')) = 'PAID'
  ) OR EXISTS (
    SELECT 1
    FROM public.dv_accounting_commission_cheques ch
    JOIN public.dv_accounting_commissions c ON c.id = ch.commission_id
    WHERE c.transaction_id = v_tx.id
      AND upper(coalesce(ch.status, '')) = 'ISSUED'
  ) THEN
    RAISE EXCEPTION 'A commission payment or issued cheque exists for TR26092901; repair stopped.';
  END IF;

  SELECT count(*), coalesce(sum(r.allocation_percent), 0)
  INTO v_rep_count, v_percent_total
  FROM public.dv_accounting_transaction_representatives r
  WHERE r.transaction_id = v_tx.id
    AND r.party_side = 'BUYER';

  IF v_rep_count <> 2 OR abs(v_percent_total - 100) > 0.0001 THEN
    RAISE EXCEPTION 'Expected exactly two buyer-side representatives totalling 100%%; repair stopped.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.dv_accounting_transaction_representatives r
    WHERE r.transaction_id = v_tx.id
      AND r.agent_id = '8df9c0ab-77ac-4071-a9c1-9eb32f46f4ef'
      AND r.party_side = 'BUYER'
      AND r.is_primary
      AND r.allocation_percent = 72.88
  ) OR NOT EXISTS (
    SELECT 1 FROM public.dv_accounting_transaction_representatives r
    WHERE r.transaction_id = v_tx.id
      AND r.agent_id = 'cc09527a-b7fb-4ae2-9ba6-db66637a5bf9'
      AND r.party_side = 'BUYER'
      AND NOT r.is_primary
      AND r.allocation_type = 'AMOUNT'
      AND r.allocation_amount = 10000
      AND r.allocation_percent = 27.12
  ) THEN
    RAISE EXCEPTION 'Saved representative assignments do not match the expected allocation; repair stopped.';
  END IF;

  SELECT count(*) INTO v_existing_count
  FROM public.dv_accounting_commission_allocations a
  WHERE a.transaction_id = v_tx.id;

  IF v_existing_count > 0 THEN
    RAISE EXCEPTION 'Commission allocation rows already exist for TR26092901; repair stopped to avoid duplicates.';
  END IF;

  SELECT * INTO v_term
  FROM public.dv_accounting_transaction_commissions tc
  WHERE tc.transaction_id = v_tx.id
    AND tc.side = 'BUYER'
    AND upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE'
    AND coalesce(tc.amount, 0) > 0
  ORDER BY tc.id
  LIMIT 1;

  IF v_term.id IS NULL OR v_term.amount <> 36875.00 THEN
    RAISE EXCEPTION 'Expected buyer-side commission term of $36,875.00 was not found; repair stopped.';
  END IF;

  FOR v_rep IN
    SELECT r.agent_id, r.party_side, r.allocation_percent, r.is_primary
    FROM public.dv_accounting_transaction_representatives r
    WHERE r.transaction_id = v_tx.id
      AND r.party_side = 'BUYER'
    ORDER BY r.is_primary DESC, r.created_at, r.id
  LOOP
    v_gross := round(v_term.amount * v_rep.allocation_percent / 100, 2);
    v_calc := public.dv_accounting_calculate_commission_fees(
      v_rep.agent_id, v_tx.id, v_gross,
      coalesce(v_tx.transaction_date, v_tx.close_date, current_date)
    );
    v_agent_share := greatest(round(coalesce((v_calc->>'agent_share')::numeric, 0), 2), 0);
    v_deductions := round(
      coalesce((v_calc->>'admin_fee')::numeric, 0)
      + coalesce((v_calc->>'lead_fee')::numeric, 0), 2
    );
    IF v_deductions > v_agent_share + 0.005 THEN
      RAISE EXCEPTION 'Transaction deductions exceed agent share for agent %; repair stopped.', v_rep.agent_id;
    END IF;
    v_brokerage_share := greatest(round(v_gross - v_agent_share, 2), 0);
    v_total_agent_payable := v_total_agent_payable + v_agent_share - v_deductions;

    INSERT INTO public.dv_accounting_commission_allocations (
      transaction_id, agent_id, represented_side, allocation_number,
      commission_term_id, allocation_percent, gross_commission,
      brokerage_share, agent_share, transaction_deductions,
      status, calculation_snapshot, approved_at, approved_by
    ) VALUES (
      v_tx.id, v_rep.agent_id, 'BUYER', 1,
      v_term.id, v_rep.allocation_percent, v_gross,
      v_brokerage_share, v_agent_share, v_deductions,
      'APPROVED',
      jsonb_build_object(
        'side_allocations', jsonb_build_array(jsonb_build_object(
          'represented_side', 'BUYER',
          'commission_side', 'BUYER',
          'commission_term_id', v_term.id,
          'allocation_percent', v_rep.allocation_percent,
          'gross_commission', v_gross
        )),
        'agent_gross_total', v_gross,
        'agent_fee_calculation', v_calc,
        'repaired_from_saved_representatives', true
      ),
      now(), NULL
    );

    SELECT c.id INTO v_commission_id
    FROM public.dv_accounting_commissions c
    WHERE c.transaction_id = v_tx.id
      AND c.agent_id = v_rep.agent_id
      AND upper(coalesce(c.status, '')) NOT IN ('PAID', 'VOID')
    ORDER BY c.id
    LIMIT 1
    FOR UPDATE;

    IF v_commission_id IS NULL THEN
      INSERT INTO public.dv_accounting_commissions (
        transaction_id, agent_id, gross_commission,
        brokerage_share, agent_share, status
      ) VALUES (
        v_tx.id, v_rep.agent_id, v_gross,
        v_brokerage_share, v_agent_share, 'UNPAID'
      );
    ELSE
      UPDATE public.dv_accounting_commissions
      SET gross_commission = v_gross,
          brokerage_share = v_brokerage_share,
          agent_share = v_agent_share,
          status = 'UNPAID',
          paid_date = NULL
      WHERE id = v_commission_id;
    END IF;

    UPDATE public.dv_accounting_commissions c
    SET status = 'VOID'
    WHERE c.transaction_id = v_tx.id
      AND c.agent_id = v_rep.agent_id
      AND upper(coalesce(c.status, '')) NOT IN ('PAID', 'VOID')
      AND c.id <> coalesce(v_commission_id, c.id)
      AND v_commission_id IS NOT NULL;
  END LOOP;

  UPDATE public.dv_accounting_transactions
  SET agent_commission = round(v_total_agent_payable, 2),
      commission_approved_agent_payable = round(v_total_agent_payable, 2),
      commission_payroll_status = 'NOT_READY'
  WHERE id = v_tx.id;
END
$repair$;
