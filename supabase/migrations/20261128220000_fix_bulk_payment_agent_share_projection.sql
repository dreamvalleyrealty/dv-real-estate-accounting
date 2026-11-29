-- Include the issued cheque's agent share in the bulk-payment loop record.
-- The brokerage transfer must continue to use gross commission less the
-- agent share actually recorded on the issued cheque.
DO $migration$
DECLARE
  v_definition text;
  v_old text := 'ch.cheque_id,ch.brokerage_hst_amount,dep.bank_account_id';
  v_new text := 'ch.cheque_id,ch.agent_share,ch.brokerage_hst_amount,dep.bank_account_id';
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'dv_accounting_issue_brokerage_bulk_payment'
    AND pg_get_function_identity_arguments(p.oid) =
      'p_commission_ids uuid[], p_operating_account_id uuid, p_payment_reference text, p_payment_date date';

  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'Brokerage bulk payment function was not found.';
  END IF;

  IF position(v_new IN v_definition) > 0 THEN
    RAISE NOTICE 'Issued cheque agent_share is already projected; no change needed.';
    RETURN;
  END IF;

  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the issued-cheque projection. No function changes were made.';
  END IF;

  v_definition := replace(v_definition, v_old, v_new);
  EXECUTE v_definition;
END
$migration$;