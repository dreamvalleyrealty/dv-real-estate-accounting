-- Broker 100% agents do not receive agent HST, even when an HST number is on file.
-- The client's HST remains allocated to brokerage HST for CRA remittance.
DO $migration$
DECLARE
  v_definition text;
  v_old text := 'IF agent_hst_number IS NOT NULL THEN';
  v_new text := $replacement$
IF agent_hst_number IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.dv_accounting_agent_fee_settings fs
       JOIN public.dv_accounting_fee_plans fp ON fp.id = fs.fee_plan_id
       WHERE fs.agent_id = c.agent_id
         AND lower(btrim(fp.name)) = 'broker 100%'
     ) THEN
$replacement$;
BEGIN
  SELECT pg_get_functiondef(
    'public.dv_accounting_issue_commission_cheque(uuid,text,date,numeric,text,boolean)'::regprocedure
  ) INTO v_definition;

  IF position(v_old IN v_definition) > 0 THEN
    v_definition := replace(v_definition, v_old, v_new);
  ELSIF position('AND lower(btrim(fp.name)) = ''broker 100%''' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the agent HST condition in commission cheque function.';
  END IF;

  EXECUTE v_definition;
END
$migration$;
