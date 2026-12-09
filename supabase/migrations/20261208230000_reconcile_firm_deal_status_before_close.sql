-- Reconcile Firm deal lifecycle from the existing firm_date.
-- The Firm workflow sets firm_date, but legacy/edit paths could leave deal_status
-- as DRAFT or CONDITIONAL. Closing must recognize that persisted Firm evidence.

WITH candidates AS (
  SELECT id, deal_status AS previous_status
  FROM public.dv_accounting_transactions
  WHERE upper(coalesce(deal_status, 'DRAFT')) IN ('DRAFT', 'CONDITIONAL')
    AND firm_date IS NOT NULL
    AND upper(coalesce(status, '')) NOT IN ('DFT', 'CLOSED')
),
repaired AS (
  UPDATE public.dv_accounting_transactions t
  SET deal_status = 'FIRM',
      deal_status_changed_at = now(),
      deal_status_changed_by = NULL
  FROM candidates c
  WHERE t.id = c.id
  RETURNING t.id, c.previous_status
)
INSERT INTO public.dv_accounting_deal_status_history
  (transaction_id, previous_status, new_status, reason, changed_by)
SELECT id, upper(coalesce(previous_status, 'DRAFT')), 'FIRM',
       'Reconciled from the existing Firm Date during lifecycle consistency repair', NULL
FROM repaired;

UPDATE public.dv_accounting_agent_trade_submissions s
SET deal_status = 'FIRM',
    updated_at = now()
FROM public.dv_accounting_transactions t
WHERE t.id = s.transaction_id
  AND t.deal_status = 'FIRM'
  AND t.firm_date IS NOT NULL
  AND upper(coalesce(s.deal_status, 'DRAFT')) IN ('DRAFT', 'CONDITIONAL');

CREATE OR REPLACE FUNCTION public.dv_accounting_close_transaction(p_transaction_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  t public.dv_accounting_transactions%ROWTYPE;
  v_previous text;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to close a transaction';
  END IF;
  IF NOT public.dv_accounting_is_trade_admin() THEN
    RAISE EXCEPTION 'Only an administrator with trade management permission can close a transaction';
  END IF;

  SELECT * INTO t
  FROM public.dv_accounting_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  v_previous := upper(coalesce(nullif(t.deal_status, ''), 'DRAFT'));

  -- firm_date is written by the Firm lifecycle action. If an older edit path
  -- persisted that date without syncing deal_status, reconcile it here rather
  -- than blocking a valid Firm transaction. DFT/TERMINATED/CLOSED stay blocked.
  IF v_previous <> 'FIRM' THEN
    IF v_previous IN ('DRAFT', 'CONDITIONAL')
       AND t.firm_date IS NOT NULL
       AND upper(coalesce(t.status, '')) NOT IN ('DFT', 'CLOSED') THEN
      UPDATE public.dv_accounting_transactions
      SET deal_status = 'FIRM',
          deal_status_changed_at = now(),
          deal_status_changed_by = auth.uid()
      WHERE id = t.id;

      UPDATE public.dv_accounting_agent_trade_submissions
      SET deal_status = 'FIRM',
          updated_at = now()
      WHERE transaction_id = t.id;

      INSERT INTO public.dv_accounting_deal_status_history
        (transaction_id, previous_status, new_status, reason, changed_by)
      VALUES
        (t.id, v_previous, 'FIRM',
         'Reconciled from the existing Firm Date during transaction closing',
         auth.uid());

      v_previous := 'FIRM';
    ELSE
      RAISE EXCEPTION 'A deal must be Firm before it can be closed';
    END IF;
  END IF;

  v_result := public.dv_accounting_close_transaction_internal(p_transaction_id);

  UPDATE public.dv_accounting_transactions
  SET deal_status = 'CLOSED',
      deal_status_changed_at = now(),
      deal_status_changed_by = auth.uid()
  WHERE id = t.id;

  UPDATE public.dv_accounting_agent_trade_submissions
  SET deal_status = 'CLOSED',
      updated_at = now()
  WHERE transaction_id = t.id;

  INSERT INTO public.dv_accounting_deal_status_history
    (transaction_id, previous_status, new_status, reason, changed_by)
  VALUES
    (t.id, 'FIRM', 'CLOSED', NULL, auth.uid());

  RETURN coalesce(v_result, '{}'::jsonb) || jsonb_build_object('deal_status', 'CLOSED');
END;
$function$;

REVOKE ALL ON FUNCTION public.dv_accounting_close_transaction(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dv_accounting_close_transaction(uuid) TO authenticated, service_role;
