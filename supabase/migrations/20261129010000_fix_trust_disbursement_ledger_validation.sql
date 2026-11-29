-- Use the posted trust ledger as the source of truth when validating trust disbursements.
-- The liability projection can be stale after historical cheque corrections.

do $migration$
declare
  v_definition text;
  v_start integer;
  v_relative_end integer;
  v_end integer;
begin
  select pg_get_functiondef(p.oid)
    into v_definition
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public'
    and p.proname='dv_accounting_post_trust_transaction'
    and pg_get_function_identity_arguments(p.oid) =
      'p_company_id uuid, p_bank_account_id uuid, p_transaction_id uuid, p_ledger_date date, p_trust_account_type text, p_direction text, p_client_name text, p_matter text, p_description text, p_amount numeric, p_reference text';

  if v_definition is null then
    raise exception 'Could not find dv_accounting_post_trust_transaction with the expected signature.';
  end if;

  v_start := strpos(v_definition, ' if p_direction=''DISBURSEMENT'' then');
  if v_start = 0 then
    raise exception 'Trust disbursement validation block was not found; refusing an unsafe function replacement.';
  end if;
  v_relative_end := strpos(substr(v_definition, v_start), ' insert into public.dv_accounting_trust_transactions');
  if v_relative_end = 0 then
    raise exception 'Trust transaction insert was not found; refusing an unsafe function replacement.';
  end if;
  v_end := v_start + v_relative_end - 1;

  v_definition := substr(v_definition, 1, v_start - 1)
    || ' if p_direction=''DISBURSEMENT'' then' || chr(10)
    || '   select coalesce(sum(case when direction=''DEPOSIT'' then amount when direction=''DISBURSEMENT'' then -amount else 0 end),0) into available' || chr(10)
    || '   from public.dv_accounting_trust_transactions' || chr(10)
    || '   where company_id=company and trust_account_type=p_trust_account_type' || chr(10)
    || '     and status=''POSTED''' || chr(10)
    || '     and coalesce(client_name,'''')=coalesce(p_client_name,'''')' || chr(10)
    || '     and coalesce(matter,'''')=coalesce(p_matter,'''');' || chr(10)
    || '   if available + 0.005 < p_amount then raise exception ''Disbursement exceeds available trust liability for this client/matter''; end if;' || chr(10)
    || ' end if;' || chr(10)
    || substr(v_definition, v_end);

  execute v_definition;
end
$migration$;
