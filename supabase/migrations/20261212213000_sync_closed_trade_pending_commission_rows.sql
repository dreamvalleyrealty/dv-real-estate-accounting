-- Preserve high-precision side allocation ratios so fixed-dollar allocations
-- remain exact when the commission preparation routine allocates by percentage.
ALTER TABLE public.dv_accounting_transaction_representatives
  ALTER COLUMN allocation_percent TYPE numeric(12,8)
  USING allocation_percent::numeric(12,8);

ALTER TABLE public.dv_accounting_commission_allocations
  ALTER COLUMN allocation_percent TYPE numeric(12,8)
  USING allocation_percent::numeric(12,8);

-- Synchronize approved allocations to pending payroll rows when an already-closed
-- transaction's representation is corrected before any commission has been paid.
CREATE OR REPLACE FUNCTION public.dv_accounting_sync_pending_commission_records_from_allocations(
  p_transaction_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  t public.dv_accounting_transactions%ROWTYPE;
  v_agent record;
  v_existing_commission_id uuid;
  v_primary_agent_id uuid;
  v_primary_commission_id uuid;
  v_updated_count integer := 0;
  v_agent_payable numeric(14,2) := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.dv_accounting_is_trade_admin() THEN
    RAISE EXCEPTION 'Only a signed-in trade administrator can synchronize pending commission records';
  END IF;

  SELECT * INTO t
  FROM public.dv_accounting_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;
  IF upper(coalesce(t.status,'')) NOT IN ('CLOSED','FINALIZED')
     OR NOT coalesce(t.commission_approved,false) THEN
    RAISE EXCEPTION 'Only a closed/finalized transaction with approved commission can be synchronized.';
  END IF;
  IF upper(coalesce(t.commission_payroll_status,'')) = 'RETURNED' THEN
    RAISE EXCEPTION 'Returned commissions must use the commission requeue workflow.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.dv_accounting_commissions c
    WHERE c.transaction_id=t.id AND upper(coalesce(c.status,''))='PAID'
  ) OR EXISTS (
    SELECT 1 FROM public.dv_accounting_commission_cheques ch
    JOIN public.dv_accounting_commissions c ON c.id=ch.commission_id
    WHERE c.transaction_id=t.id AND upper(coalesce(ch.status,''))='ISSUED'
  ) THEN
    RAISE EXCEPTION 'A paid commission or issued cheque exists. Use the paid-commission correction workflow.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dv_accounting_commission_allocations a
    WHERE a.transaction_id=t.id AND a.status='APPROVED'
  ) THEN
    RAISE EXCEPTION 'No approved side allocations are available to synchronize.';
  END IF;

  SELECT r.agent_id INTO v_primary_agent_id
  FROM public.dv_accounting_transaction_representatives r
  WHERE r.transaction_id=t.id AND r.is_primary IS TRUE
  ORDER BY r.created_at,r.id
  LIMIT 1;
  v_primary_agent_id := coalesce(v_primary_agent_id,t.agent_id);

  FOR v_agent IN
    SELECT a.agent_id,
           round(sum(a.gross_commission),2) AS gross_commission,
           round(sum(a.brokerage_share),2) AS brokerage_share,
           round(sum(a.agent_share),2) AS agent_share
    FROM public.dv_accounting_commission_allocations a
    WHERE a.transaction_id=t.id AND a.status='APPROVED'
    GROUP BY a.agent_id
    ORDER BY a.agent_id
  LOOP
    SELECT c.id INTO v_existing_commission_id
    FROM public.dv_accounting_commissions c
    WHERE c.transaction_id=t.id
      AND c.agent_id=v_agent.agent_id
      AND upper(coalesce(c.status,'')) NOT IN ('PAID','VOID')
    ORDER BY c.id
    LIMIT 1
    FOR UPDATE;

    IF v_existing_commission_id IS NULL THEN
      INSERT INTO public.dv_accounting_commissions(
        transaction_id,agent_id,gross_commission,brokerage_share,agent_share,status
      ) VALUES (
        t.id,v_agent.agent_id,v_agent.gross_commission,
        v_agent.brokerage_share,v_agent.agent_share,'UNPAID'
      ) RETURNING id INTO v_existing_commission_id;
    ELSE
      UPDATE public.dv_accounting_commissions
      SET gross_commission=v_agent.gross_commission,
          brokerage_share=v_agent.brokerage_share,
          agent_share=v_agent.agent_share,
          status='UNPAID',
          paid_date=NULL
      WHERE id=v_existing_commission_id;
    END IF;

    UPDATE public.dv_accounting_commissions
    SET status='VOID'
    WHERE transaction_id=t.id
      AND agent_id=v_agent.agent_id
      AND id<>v_existing_commission_id
      AND upper(coalesce(status,'')) NOT IN ('PAID','VOID');

    IF v_agent.agent_id=v_primary_agent_id THEN
      v_primary_commission_id:=v_existing_commission_id;
    END IF;

    v_agent_payable:=v_agent_payable+v_agent.agent_share;
    v_updated_count:=v_updated_count+1;
    v_existing_commission_id:=NULL;
  END LOOP;

  UPDATE public.dv_accounting_commissions c
  SET status='VOID'
  WHERE c.transaction_id=t.id
    AND upper(coalesce(c.status,'')) NOT IN ('PAID','VOID')
    AND NOT EXISTS (
      SELECT 1 FROM public.dv_accounting_commission_allocations a
      WHERE a.transaction_id=t.id AND a.agent_id=c.agent_id AND a.status='APPROVED'
    );

  UPDATE public.dv_accounting_transactions
  SET commission_id=coalesce(v_primary_commission_id,commission_id),
      agent_commission=round(v_agent_payable,2),
      commission_approved_agent_payable=round(v_agent_payable,2),
      commission_payroll_status='NOT_READY'
  WHERE id=t.id;

  RETURN jsonb_build_object(
    'ok',true,
    'transaction_id',t.id,
    'updated_agent_commission_rows',v_updated_count,
    'agent_payable',round(v_agent_payable,2),
    'commission_payroll_status','NOT_READY'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.dv_accounting_sync_pending_commission_records_from_allocations(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dv_accounting_sync_pending_commission_records_from_allocations(uuid) TO authenticated,service_role;
