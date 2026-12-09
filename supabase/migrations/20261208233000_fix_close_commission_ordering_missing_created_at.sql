DO $migration$
DECLARE
  v_definition text;
  v_fixed text;
BEGIN
  SELECT pg_get_functiondef(
    'public.dv_accounting_close_transaction_internal(uuid)'::regprocedure
  )
  INTO v_definition;

  -- dv_accounting_commissions has no created_at column in production.
  -- Use the commission UUID as the deterministic tie-break/order key instead.
  v_fixed := replace(v_definition, 'c.created_at, c.id', 'c.id');

  IF v_fixed = v_definition THEN
    RAISE EXCEPTION 'Expected commission ordering expression was not found; refusing to alter the function';
  END IF;

  EXECUTE v_fixed;
END;
$migration$;