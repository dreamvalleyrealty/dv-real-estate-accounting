-- Enforce configured trade document requirements in the database before approval.
-- The client-side checklist is helpful, but this RPC is the authoritative approval gate.

create or replace function public.dv_accounting_approve_agent_trade_submission(p_submission_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  s public.dv_accounting_agent_trade_submissions%rowtype;
  v_tx_id uuid;
  v_company_id uuid;
  v_side text;
  v_global_types jsonb := '[]'::jsonb;
  v_global_counts jsonb := '{}'::jsonb;
  v_side_rules jsonb := '{}'::jsonb;
  v_required_types jsonb := '[]'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_type text;
  v_required_count integer;
  v_approved_count integer;
  v_missing text[] := array[]::text[];
begin
  if not public.dv_accounting_is_trade_admin() then
    raise exception 'Only the Trade Admin Manager or an administrator can approve trade submissions';
  end if;

  select * into s
  from public.dv_accounting_agent_trade_submissions
  where id = p_submission_id
  for update;

  if not found then raise exception 'Trade submission not found'; end if;
  if s.status = 'APPROVED' and s.transaction_id is not null then return s.transaction_id; end if;
  if s.status not in ('SUBMITTED','NEEDS_CHANGES') then
    raise exception 'Only submitted or change-requested trades can be approved';
  end if;

  select a.company_id into v_company_id
  from public.dv_accounting_agents a
  where a.id = s.agent_id;

  select coalesce(value, '[]'::jsonb) into v_global_types
  from public.dv_accounting_settings
  where company_id = v_company_id and key = 'TRADE_REQUIRED_DOCUMENT_TYPES'
  limit 1;
  v_global_types := coalesce(v_global_types, '["APS","MLS","COMMISSION"]'::jsonb);

  select coalesce(value, '{}'::jsonb) into v_global_counts
  from public.dv_accounting_settings
  where company_id = v_company_id and key = 'TRADE_REQUIRED_DOCUMENT_COUNTS'
  limit 1;
  v_global_counts := coalesce(v_global_counts, '{}'::jsonb);

  select coalesce(value, '{}'::jsonb) into v_side_rules
  from public.dv_accounting_settings
  where company_id = v_company_id and key = 'TRADE_DOCUMENT_REQUIREMENTS_BY_SIDE'
  limit 1;
  v_side_rules := coalesce(v_side_rules, '{}'::jsonb);

  v_side := upper(coalesce(nullif(trim(s.representation_side), ''),
                           nullif(trim(s.payload->>'side'), ''),
                           'SELLER'));
  if upper(coalesce(s.payload->>'transaction_type','BUY_SELL')) = 'LEASE' then
    v_side := case when v_side = 'TENANT' then 'TENANT' else 'LANDLORD' end;
  else
    v_side := case when v_side = 'BUYER' then 'BUYER' else 'SELLER' end;
  end if;

  if jsonb_typeof(v_side_rules->v_side) = 'object' then
    v_required_types := coalesce(v_side_rules->v_side->'required', v_side_rules->v_side->'types', v_global_types);
    v_counts := coalesce(v_side_rules->v_side->'counts', v_global_counts);
  else
    v_required_types := v_global_types;
    v_counts := v_global_counts;
  end if;

  if jsonb_typeof(v_required_types) <> 'array' then
    raise exception 'Trade document requirements for side % are not configured as an array', v_side;
  end if;

  for v_type in
    select jsonb_array_elements_text(v_required_types)
  loop
    if exists (
      select 1
      from public.dv_accounting_document_requirement_exceptions e
      where e.submission_type = 'TRADE'
        and e.submission_id = s.id
        and e.document_type = v_type
        and length(trim(coalesce(e.reason,''))) >= 10
    ) then
      continue;
    end if;

    v_required_count := greatest(1, coalesce(nullif(v_counts->>v_type,'')::integer, 1));

    select count(*)::integer into v_approved_count
    from public.dv_accounting_agent_trade_documents d
    where d.submission_id = s.id
      and d.document_type = v_type
      and (
        d.requirement_waived = true
        or upper(coalesce(d.match_status,'PENDING')) in ('MATCH','APPROVED')
      );

    if v_approved_count < v_required_count then
      v_missing := array_append(v_missing, v_type || ' (' || v_approved_count::text || '/' || v_required_count::text || ')');
    end if;
  end loop;

  if cardinality(v_missing) > 0 then
    raise exception 'Trade approval blocked. Required documents missing or not approved: %', array_to_string(v_missing, ', ');
  end if;

  v_tx_id := public.dv_accounting_ensure_agent_trade_transaction(s.id);

  update public.dv_accounting_agent_trade_submissions
  set status = 'APPROVED',
      transaction_id = v_tx_id,
      review_notes = null,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  where id = s.id;

  return v_tx_id;
end;
$function$;

revoke all on function public.dv_accounting_approve_agent_trade_submission(uuid) from public, anon;
grant execute on function public.dv_accounting_approve_agent_trade_submission(uuid) to authenticated;
