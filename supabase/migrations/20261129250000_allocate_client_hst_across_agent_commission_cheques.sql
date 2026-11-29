-- Allocate the transaction's client HST across each agent's single combined commission cheque.
begin;
create or replace function public.dv_accounting_get_commission_client_hst_share(p_commission_id uuid)
returns numeric(14,2)
language plpgsql
set search_path to ''
as $function$
declare
  c public.dv_accounting_commissions%rowtype;
  t public.dv_accounting_transactions%rowtype;
  v_total_gross numeric(14,2) := 0;
  v_allocated_hst numeric(14,2) := 0;
  v_remaining_hst numeric(14,2) := 0;
  v_open_commission_count integer := 0;
begin
  select * into c
  from public.dv_accounting_commissions
  where id = p_commission_id;
  if not found then
    raise exception 'Commission record not found while allocating client HST.';
  end if;

  select * into t
  from public.dv_accounting_transactions
  where id = c.transaction_id;
  if not found then
    raise exception 'Transaction not found while allocating client HST.';
  end if;

  if coalesce(t.hst_amount, 0) <= 0 then
    return round(coalesce(c.gross_commission, 0) * 13 / 100, 2);
  end if;

  select round(coalesce(sum(x.gross_commission), 0), 2)
  into v_total_gross
  from public.dv_accounting_commissions x
  where x.transaction_id = t.id
    and upper(coalesce(x.status, '')) <> 'VOID';

  if v_total_gross <= 0 then
    return round(coalesce(t.hst_amount, 0), 2);
  end if;

  select round(coalesce(sum(ch.client_hst_amount), 0), 2)
  into v_allocated_hst
  from public.dv_accounting_commission_cheques ch
  join public.dv_accounting_commissions x on x.id = ch.commission_id
  where x.transaction_id = t.id
    and upper(coalesce(ch.status, '')) = 'ISSUED';

  v_remaining_hst := greatest(round(t.hst_amount - v_allocated_hst, 2), 0);

  select count(*)
  into v_open_commission_count
  from public.dv_accounting_commissions x
  where x.transaction_id = t.id
    and upper(coalesce(x.status, '')) not in ('PAID', 'VOID')
    and not exists (
      select 1
      from public.dv_accounting_commission_cheques ch
      where ch.commission_id = x.id
        and upper(coalesce(ch.status, '')) = 'ISSUED'
    );

  if v_open_commission_count <= 1 then
    return v_remaining_hst;
  end if;

  return least(
    v_remaining_hst,
    round(t.hst_amount * coalesce(c.gross_commission, 0) / v_total_gross, 2)
  );
end;
$function$;

revoke all on function public.dv_accounting_get_commission_client_hst_share(uuid) from public;
revoke all on function public.dv_accounting_get_commission_client_hst_share(uuid) from anon, authenticated;


CREATE OR REPLACE FUNCTION public.dv_accounting_issue_commission_cheque(p_commission_id uuid, p_cheque_number text DEFAULT NULL::text, p_cheque_date date DEFAULT CURRENT_DATE, p_adjustment numeric DEFAULT 0, p_notes text DEFAULT NULL::text, p_deduct_desk_fees boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c public.dv_accounting_commissions%ROWTYPE;
  t public.dv_accounting_transactions%ROWTYPE;
  a public.dv_accounting_agents%ROWTYPE;
  calc jsonb;
  cheque_id uuid;
  transaction_fees numeric(14,2) := 0;
  total_fees numeric(14,2) := 0;
  agent_share numeric(14,2) := 0;
  agent_hst_number text;
  agent_hst_rate numeric(6,3) := 13;
  agent_hst numeric(14,2) := 0;
  client_hst numeric(14,2) := 0;
  brokerage_hst numeric(14,2) := 0;
  gross_amt numeric(14,2) := 0;
  available_before_charges numeric(14,2) := 0;
  remaining_capacity numeric(14,2) := 0;
  total_outstanding numeric(14,2) := 0;
  total_charge_deduction numeric(14,2) := 0;
  desk_fees numeric(14,2) := 0;
  recurring_fees numeric(14,2) := 0;
  service_fees numeric(14,2) := 0;
  general_fees numeric(14,2) := 0;
  charge_total numeric(14,2) := 0;
  direct_paid numeric(14,2) := 0;
  previously_allocated numeric(14,2) := 0;
  charge_balance numeric(14,2) := 0;
  amount_to_apply numeric(14,2) := 0;
  balance_after numeric(14,2) := 0;
  allocations jsonb := '[]'::jsonb;
  charge_row record;
  allocation_row record;
BEGIN
  SELECT * INTO c
  FROM public.dv_accounting_commissions
  WHERE id = p_commission_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commission record not found'; END IF;
  IF upper(coalesce(c.status,'')) = 'PAID' THEN
    RAISE EXCEPTION 'Commission has already been paid';
  END IF;
  IF upper(coalesce(c.status,'')) IN ('RETURNED', 'VOID') THEN
    RAISE EXCEPTION 'A returned or void commission cannot be paid. Send the corrected commission back to payroll first.';
  END IF;

  SELECT * INTO t
  FROM public.dv_accounting_transactions
  WHERE id = c.transaction_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;

  SELECT * INTO a
  FROM public.dv_accounting_agents
  WHERE id = c.agent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agent not found'; END IF;

  gross_amt := coalesce(c.gross_commission, t.gross_commission, 0);
  calc := public.dv_accounting_calculate_commission_fees(
    c.agent_id, c.transaction_id, gross_amt, coalesce(t.transaction_date, p_cheque_date)
  );
  agent_share := coalesce((calc->>'agent_share')::numeric, 0);
  transaction_fees := coalesce((calc->>'admin_fee')::numeric, 0)
                    + coalesce((calc->>'lead_fee')::numeric, 0);

  agent_hst_number := nullif(btrim(
    CASE WHEN coalesce(a.incorporated, false)
      THEN coalesce(a.prec_hst_number, a.hst_number)
      ELSE coalesce(a.hst_number, a.prec_hst_number)
    END
  ), '');
  IF agent_hst_number IS NOT NULL THEN
    -- Preserve the existing rule: agent HST is calculated before agent-charge deductions.
    agent_hst := round(greatest(agent_share - transaction_fees, 0) * agent_hst_rate / 100, 2);
  END IF;

  client_hst := public.dv_accounting_get_commission_client_hst_share(c.id);
  brokerage_hst := greatest(client_hst - agent_hst, 0);

  available_before_charges := round(agent_share - transaction_fees + agent_hst + coalesce(p_adjustment, 0), 2);
  IF available_before_charges < -0.005 THEN
    RAISE EXCEPTION 'Transaction fees exceed the agent commission and HST available for payment. Review the commission calculation before issuing.';
  END IF;
  remaining_capacity := greatest(available_before_charges, 0);

  -- Oldest outstanding charges are recovered first. Charge rows are locked so that
  -- simultaneous direct payments and commission payouts cannot allocate the same balance.
  FOR charge_row IN
    SELECT ch.*
    FROM public.dv_accounting_commission_charges ch
    WHERE ch.agent_id = c.agent_id
      AND ch.charge_type IN (
        'DESK_FEE', 'RECURRING_FEE', 'ADD_ON_SERVICE',
        'GENERAL_EXPENSE', 'GENERAL_EXP', 'OTHER_FEE'
      )
      AND ch.status IN ('OPEN', 'PARTIAL')
      AND ch.applied_to_cheque_id IS NULL
    ORDER BY ch.created_at, ch.id
    FOR UPDATE OF ch
  LOOP
    SELECT coalesce(sum(p.amount), 0)
    INTO direct_paid
    FROM public.dv_accounting_agent_charge_payments p
    WHERE p.charge_id = charge_row.id;

    SELECT coalesce(sum(x.amount), 0)
    INTO previously_allocated
    FROM public.dv_accounting_agent_charge_commission_allocations x
    WHERE x.charge_id = charge_row.id;

    charge_total := round(
      coalesce(charge_row.amount, 0)
      + CASE WHEN charge_row.hst_applicable THEN coalesce(charge_row.hst_amount, 0) ELSE 0 END,
      2
    );
    charge_balance := greatest(round(
      charge_total - coalesce(charge_row.paid_amount, 0) - direct_paid - previously_allocated,
      2
    ), 0);
    total_outstanding := total_outstanding + charge_balance;

    amount_to_apply := least(charge_balance, remaining_capacity);
    IF amount_to_apply > 0.005 THEN
      amount_to_apply := round(amount_to_apply, 2);
      balance_after := greatest(round(charge_balance - amount_to_apply, 2), 0);
      allocations := allocations || jsonb_build_array(jsonb_build_object(
        'charge_id', charge_row.id,
        'charge_type', charge_row.charge_type,
        'amount', amount_to_apply,
        'balance_after', balance_after
      ));

      total_charge_deduction := total_charge_deduction + amount_to_apply;
      remaining_capacity := greatest(round(remaining_capacity - amount_to_apply, 2), 0);

      CASE charge_row.charge_type
        WHEN 'DESK_FEE' THEN desk_fees := desk_fees + amount_to_apply;
        WHEN 'RECURRING_FEE' THEN recurring_fees := recurring_fees + amount_to_apply;
        WHEN 'ADD_ON_SERVICE' THEN service_fees := service_fees + amount_to_apply;
        ELSE general_fees := general_fees + amount_to_apply;
      END CASE;
    END IF;
  END LOOP;

  total_charge_deduction := round(total_charge_deduction, 2);
  total_fees := round(transaction_fees + total_charge_deduction, 2);

  INSERT INTO public.dv_accounting_commission_cheques(
    company_id, agent_id, commission_id, cheque_number, cheque_date, gross_commission,
    agent_share, total_fees, adjustments, status, issued_at, notes,
    agent_hst_number, agent_hst_rate, agent_hst_amount, brokerage_hst_amount, client_hst_amount
  ) VALUES (
    t.company_id, c.agent_id, c.id, p_cheque_number, p_cheque_date, gross_amt,
    agent_share, total_fees, coalesce(p_adjustment, 0), 'ISSUED', now(), p_notes,
    agent_hst_number, agent_hst_rate, agent_hst, brokerage_hst, client_hst
  ) RETURNING id INTO cheque_id;

  FOR allocation_row IN
    SELECT *
    FROM jsonb_to_recordset(allocations)
      AS x(charge_id uuid, charge_type text, amount numeric, balance_after numeric)
  LOOP
    INSERT INTO public.dv_accounting_agent_charge_commission_allocations(
      company_id, agent_id, charge_id, commission_cheque_id, amount, recorded_by
    ) VALUES (
      t.company_id, c.agent_id, allocation_row.charge_id, cheque_id,
      round(allocation_row.amount, 2), auth.uid()
    );

    UPDATE public.dv_accounting_commission_charges
    SET status = CASE WHEN allocation_row.balance_after <= 0.005 THEN 'APPLIED' ELSE 'PARTIAL' END,
        applied_to_cheque_id = CASE WHEN allocation_row.balance_after <= 0.005 THEN cheque_id ELSE NULL END
    WHERE id = allocation_row.charge_id;
  END LOOP;

  INSERT INTO public.dv_accounting_commission_charges(
    commission_id, transaction_id, agent_id, charge_type, description,
    amount, source_rule_id, status, applied_to_cheque_id
  )
  SELECT c.id, c.transaction_id, c.agent_id, x.charge_type, x.description, x.amount,
    CASE WHEN x.charge_type IN ('ADMIN_FEE', 'LEAD_FEE') THEN (calc->>'fee_rule_id')::uuid ELSE NULL END,
    'APPLIED', cheque_id
  FROM jsonb_to_recordset(jsonb_build_array(
    jsonb_build_object('charge_type', 'ADMIN_FEE', 'description', 'Transaction admin fee',
      'amount', coalesce((calc->>'admin_fee')::numeric, 0)),
    jsonb_build_object('charge_type', 'LEAD_FEE', 'description', 'Transaction lead fee',
      'amount', coalesce((calc->>'lead_fee')::numeric, 0))
  )) AS x(charge_type text, description text, amount numeric)
  WHERE x.amount <> 0;

  UPDATE public.dv_accounting_commissions
  SET status = 'PAID', paid_date = p_cheque_date
  WHERE id = c.id;

  UPDATE public.dv_accounting_commission_allocations
  SET status = 'POSTED'
  WHERE transaction_id = c.transaction_id
    AND agent_id = c.agent_id
    AND status = 'APPROVED';

  RETURN jsonb_build_object(
    'cheque_id', cheque_id,
    'commission_id', c.id,
    'agent_share', agent_share,
    'agent_hst_number', agent_hst_number,
    'agent_hst_rate', agent_hst_rate,
    'agent_hst_amount', agent_hst,
    'brokerage_hst_amount', brokerage_hst,
    'client_hst_amount', client_hst,
    'transaction_fees', transaction_fees,
    'desk_fees', round(desk_fees, 2),
    'recurring_fees', round(recurring_fees, 2),
    'service_fees', round(service_fees, 2),
    'general_expense', round(general_fees, 2),
    'total_outstanding_agent_charges', round(total_outstanding, 2),
    'total_agent_charge_deduction', total_charge_deduction,
    'remaining_agent_charge_balance', greatest(round(total_outstanding - total_charge_deduction, 2), 0),
    'total_fees', total_fees,
    'net_amount', greatest(round(agent_share - total_fees + coalesce(p_adjustment, 0) + agent_hst, 2), 0),
    'deducted_agent_charges', true,
    'calculation', calc
  );
END;
$function$
;
commit;
