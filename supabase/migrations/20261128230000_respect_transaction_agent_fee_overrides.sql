-- Respect transaction-specific commission terms when calculating an agent cheque.
-- The saved transaction split and manual admin-fee override are the approved snapshot;
-- current agent fee rules must not silently replace them on payout day.
DO $migration$
DECLARE
  v_definition text;
  v_old_decl text := '  rule public.dv_accounting_agent_fee_rules%rowtype;';
  v_new_decl text := E'  rule public.dv_accounting_agent_fee_rules%rowtype;\n  agent_info public.dv_accounting_transaction_agent_info%rowtype;';
  v_old_load text := '  IF NOT FOUND THEN RAISE EXCEPTION ''Transaction not found''; END IF;';
  v_new_load text := E'  IF NOT FOUND THEN RAISE EXCEPTION ''Transaction not found''; END IF;\n\n  SELECT * INTO agent_info\n  FROM public.dv_accounting_transaction_agent_info\n  WHERE transaction_id=p_transaction_id AND agent_id=p_agent_id\n  ORDER BY created_at DESC LIMIT 1;';
  v_old_split text := '  desk_fee:=COALESCE(rule.desk_fee,fs.desk_fee_override,plan.desk_fee,0);';
  v_new_split text := E'  IF agent_info.split_percent IS NOT NULL THEN\n    split_pct:=agent_info.split_percent;\n  END IF;\n\n  desk_fee:=COALESCE(rule.desk_fee,fs.desk_fee_override,plan.desk_fee,0);';
  v_old_admin text := '  IF admin_type=''PERCENT'' THEN admin_fee:=ROUND(COALESCE(p_gross_commission,0)*admin_value/100,2); ELSE admin_fee:=ROUND(admin_value,2); END IF;';
  v_new_admin text := E'  IF admin_type=''PERCENT'' THEN admin_fee:=ROUND(COALESCE(p_gross_commission,0)*admin_value/100,2); ELSE admin_fee:=ROUND(admin_value,2); END IF;\n\n  IF agent_info.manual_admin_fee_enabled IS TRUE THEN\n    admin_fee:=ROUND(GREATEST(COALESCE(agent_info.manual_admin_fee_amount,0),0),2);\n  END IF;';
BEGIN
  SELECT pg_get_functiondef('public.dv_accounting_calculate_commission_fees(uuid,uuid,numeric,date)'::regprocedure)
    INTO v_definition;

  IF position(v_new_decl IN v_definition)=0 THEN
    IF position(v_old_decl IN v_definition)=0 THEN
      RAISE EXCEPTION 'Could not locate commission fee function declaration.';
    END IF;
    v_definition:=replace(v_definition,v_old_decl,v_new_decl);
  END IF;

  IF position('SELECT * INTO agent_info' IN v_definition)=0 THEN
    IF position(v_old_load IN v_definition)=0 THEN
      RAISE EXCEPTION 'Could not locate transaction lookup in commission fee function.';
    END IF;
    v_definition:=replace(v_definition,v_old_load,v_new_load);
  END IF;

  IF position('IF agent_info.split_percent IS NOT NULL' IN v_definition)=0 THEN
    IF position(v_old_split IN v_definition)=0 THEN
      RAISE EXCEPTION 'Could not locate commission split calculation.';
    END IF;
    v_definition:=replace(v_definition,v_old_split,v_new_split);
  END IF;

  IF position('IF agent_info.manual_admin_fee_enabled IS TRUE' IN v_definition)=0 THEN
    IF position(v_old_admin IN v_definition)=0 THEN
      RAISE EXCEPTION 'Could not locate admin fee calculation.';
    END IF;
    v_definition:=replace(v_definition,v_old_admin,v_new_admin);
  END IF;

  EXECUTE v_definition;
END
$migration$;
