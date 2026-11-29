-- Correct brokerage bulk-payment calculations to use the issued cheque's
-- agent share, rather than the unreliable legacy commission.brokerage_share.
-- The actual brokerage share is gross commission less the agent share
-- recorded on the issued cheque.
do $migration$
declare
 v_definition text;
 v_old text;
 v_new text;
begin
 select pg_get_functiondef(p.oid) into v_definition
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='dv_accounting_issue_brokerage_bulk_payment'
   and pg_get_function_identity_arguments(p.oid)='p_commission_ids uuid[], p_operating_account_id uuid, p_payment_reference text, p_payment_date date';
 if v_definition is null then raise exception 'Brokerage bulk payment function was not found.'; end if;

 v_old := 'select c.id commission_id,c.transaction_id,c.status commission_status,c.brokerage_share,t.company_id,t.transaction_number,';
 v_new := 'select c.id commission_id,c.transaction_id,c.status commission_status,c.brokerage_share,c.gross_commission,t.company_id,t.transaction_number,';
 if position(v_old in v_definition)=0 then raise exception 'Could not locate commission selection in brokerage bulk payment function.'; end if;
 v_definition := replace(v_definition,v_old,v_new);

 v_old := 'select x.id cheque_id,x.brokerage_hst_amount from public.dv_accounting_commission_cheques x';
 v_new := 'select x.id cheque_id,x.agent_share,x.brokerage_hst_amount from public.dv_accounting_commission_cheques x';
 if position(v_old in v_definition)=0 then raise exception 'Could not locate issued cheque selection in brokerage bulk payment function.'; end if;
 v_definition := replace(v_definition,v_old,v_new);

 v_old := 'v_brokerage_amount:=round(coalesce(v_commission.brokerage_share,0),2);';
 v_new := 'v_brokerage_amount:=round(greatest(coalesce(v_commission.gross_commission,0)-coalesce(v_commission.agent_share,0),0),2);';
 if position(v_old in v_definition)=0 then raise exception 'Could not locate brokerage share calculation in bulk payment function.'; end if;
 v_definition := replace(v_definition,v_old,v_new);

 execute v_definition;
end
$migration$;
