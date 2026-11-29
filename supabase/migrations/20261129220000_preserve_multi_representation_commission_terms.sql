-- Preserve both sides' commission terms when synchronizing a multi-representation trade.
-- Existing commission-term row IDs and financial history are retained.
begin;
CREATE OR REPLACE FUNCTION public.dv_accounting_ensure_agent_trade_transaction(p_submission_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.dv_accounting_agent_trade_submissions%rowtype;
  t public.dv_accounting_transactions%rowtype;
  p jsonb;
  v_tx_id uuid;
  v_tx_no text;
  v_person jsonb;
  v_condition jsonb;
  v_name text;
  v_first text;
  v_last text;
  v_type text;
  v_commission numeric;
  v_percent numeric;
  v_commission_side record;
  v_source_payload jsonb;
  v_source_side text;
  v_side text;
  v_basis text;
  v_existing_commission_id uuid;
begin
  if not public.dv_accounting_is_trade_admin() and not exists (
    select 1
    from public.dv_accounting_agent_trade_submissions own_submission
    where own_submission.id = p_submission_id
      and own_submission.agent_id = public.dv_accounting_my_agent_id()
      and (
        own_submission.status in ('SUBMITTED', 'NEEDS_CHANGES')
        or (own_submission.status = 'DRAFT'
            and own_submission.representation_group_id is not null
            and own_submission.transaction_id is not null)
      )
  ) then
    raise exception 'Only the assigned agent for an active submission or a linked representation draft can synchronize the transaction';
  end if;

  select * into s
  from public.dv_accounting_agent_trade_submissions
  where id = p_submission_id
  for update;

  if not found then raise exception 'Trade submission not found'; end if;
  p := coalesce(s.payload, '{}'::jsonb);
  IF s.representation_group_id IS NOT NULL AND s.transaction_id IS NOT NULL THEN
    SELECT nullif(trim(transaction_number), '') INTO v_tx_no
    FROM public.dv_accounting_transactions WHERE id = s.transaction_id;
  END IF;
  v_tx_no := coalesce(v_tx_no, nullif(trim(coalesce(p->>'transaction_number','')), ''), nullif(trim(coalesce(s.trade_number,'')), ''), 'AG-' || upper(substr(replace(s.id::text,'-',''),1,10)));
  IF s.representation_group_id IS NOT NULL THEN
    p := jsonb_set(p, '{side}', to_jsonb(coalesce((
      SELECT nullif(trim(primary_side.payload->>'side'), '')
      FROM public.dv_accounting_agent_trade_submissions primary_side
      WHERE primary_side.representation_group_id = s.representation_group_id
        AND primary_side.id <> s.id
        AND nullif(trim(coalesce(primary_side.payload->>'opposite_side_dv_agent_id','')), '') IS NOT NULL
      ORDER BY primary_side.created_at
      LIMIT 1
    ), p->>'side')), true);

    p := jsonb_set(p, '{gross_commission}', to_jsonb(coalesce((
      SELECT nullif(trim(commission_side.payload->>'gross_commission'), '')::numeric
      FROM public.dv_accounting_agent_trade_submissions commission_side
      WHERE commission_side.representation_group_id = s.representation_group_id
        AND commission_side.representation_side IN ('SELLER', 'LANDLORD')
      ORDER BY commission_side.created_at
      LIMIT 1
    ), nullif(trim(p->>'gross_commission'), '')::numeric, 0)), true);
  END IF;


  v_tx_id := s.transaction_id;

  -- The listing transaction is canonical. A submission may already have a separate
  -- draft transaction from a change-request workflow; prefer the listing-linked
  -- transaction so the original deposit receipt, trust ledger, and trade all share
  -- one transaction id. Resolve the listing id from the dedicated column first,
  -- then fall back to the historical payload field.
  if coalesce(nullif(trim(coalesce(p->>'listing_id','')), '')::uuid, null::uuid) is not null then
    select * into t
    from public.dv_accounting_transactions x
    where x.listing_id = coalesce(nullif(trim(coalesce(p->>'listing_id','')), '')::uuid, null::uuid)
    order by
      case when exists (
        select 1 from public.dv_accounting_trust_transactions d
        where d.transaction_id = x.id
          and d.direction = 'DEPOSIT'
          and d.trust_account_type = 'REAL_ESTATE_TRUST'
          and d.status = 'POSTED'
      ) then 0 else 1 end,
      x.created_at asc
    limit 1
    for update;

    if found and v_tx_id is distinct from t.id then
      v_tx_id := t.id;
      update public.dv_accounting_agent_trade_submissions
      set transaction_id = v_tx_id, updated_at = now()
      where id = s.id;
    end if;
  end if;


  -- If the submission is linked to an existing listing, reuse that listing's
  -- accounting transaction before creating a new one.
  if v_tx_id is null and nullif(trim(coalesce(p->>'listing_id','')), '') is not null then
    select id into v_tx_id
    from public.dv_accounting_transactions
    where listing_id = nullif(trim(coalesce(p->>'listing_id','')), '')::uuid
    order by created_at asc
    limit 1
    for update;
  end if;

  -- If a transaction number already exists, reuse it to avoid duplicate records.
  if v_tx_id is null then
    select id into v_tx_id
    from public.dv_accounting_transactions
    where transaction_number = v_tx_no
    order by created_at asc
    limit 1
    for update;
  end if;


  if v_tx_id is not null then
    select * into t from public.dv_accounting_transactions where id = v_tx_id for update;
    if found and upper(coalesce(t.status,'DRAFT')) not in ('DRAFT','RETURNED') then
      return v_tx_id;
    end if;
  end if;

  if v_tx_id is null or not found then
    insert into public.dv_accounting_transactions (
      company_id, listing_id, transaction_number, status, transaction_date, property_address,
      client_name, side, sale_price, gross_commission, agent_id,
      street_number, street_name, unit_number, city, province, postal_code,
      offer_date, firm_date, close_date, entry_date, mls_number, transaction_type
    ) values (
      (select a.company_id from public.dv_accounting_agents a where a.id = s.agent_id limit 1),
      coalesce(s.listing_id, nullif(trim(coalesce(p->>'listing_id','')), '')::uuid),
      v_tx_no, 'DRAFT',
      nullif(p->>'transaction_date','')::date,
      coalesce(nullif(trim(coalesce(p->>'property_address','')),''), concat_ws(', ', nullif(p->>'street_number',''),nullif(p->>'street_name',''),nullif(p->>'city',''),nullif(p->>'province',''),nullif(p->>'postal_code',''))),
      nullif(trim(coalesce(p->>'client_name',p->>'buyer_name',p->>'seller_name','')),''),
      nullif(trim(coalesce(p->>'side','')),''),
      coalesce(nullif(p->>'sale_price','')::numeric,0),
      coalesce(nullif(p->>'gross_commission','')::numeric,0),
      s.agent_id,
      nullif(p->>'street_number',''), nullif(p->>'street_name',''), nullif(p->>'unit_number',''),
      nullif(p->>'city',''), coalesce(nullif(p->>'province',''),'ON'), nullif(p->>'postal_code',''),
      nullif(p->>'offer_date','')::date, nullif(p->>'firm_date','')::date, nullif(p->>'close_date','')::date,
      current_date, nullif(p->>'mls_number',''), coalesce(nullif(p->>'transaction_type',''),'BUY_SELL')
    ) returning id into v_tx_id;
  else
    update public.dv_accounting_transactions
    set status = 'DRAFT',
        listing_id = coalesce(listing_id, s.listing_id, nullif(trim(coalesce(p->>'listing_id','')), '')::uuid),
        transaction_number = v_tx_no,
        transaction_date = coalesce(nullif(p->>'transaction_date','')::date, transaction_date),
        property_address = coalesce(nullif(trim(coalesce(p->>'property_address','')),''), property_address),
        client_name = coalesce(nullif(trim(coalesce(p->>'client_name',p->>'buyer_name',p->>'seller_name','')),''), client_name),
        side = coalesce(nullif(trim(coalesce(p->>'side','')),''), side),
        sale_price = coalesce(nullif(p->>'sale_price','')::numeric, sale_price, 0),
        gross_commission = coalesce(nullif(p->>'gross_commission','')::numeric, gross_commission, 0),
        agent_id = coalesce(agent_id,s.agent_id),
        street_number = coalesce(nullif(p->>'street_number',''),street_number),
        street_name = coalesce(nullif(p->>'street_name',''),street_name),
        unit_number = coalesce(nullif(p->>'unit_number',''),unit_number),
        city = coalesce(nullif(p->>'city',''),city),
        province = coalesce(nullif(p->>'province',''),province,'ON'),
        postal_code = coalesce(nullif(p->>'postal_code',''),postal_code),
        offer_date = coalesce(nullif(p->>'offer_date','')::date,offer_date),
        firm_date = coalesce(nullif(p->>'firm_date','')::date,firm_date),
        close_date = coalesce(nullif(p->>'close_date','')::date,close_date),
        mls_number = coalesce(nullif(p->>'mls_number',''),mls_number),
        transaction_type = coalesce(nullif(p->>'transaction_type',''),transaction_type,'BUY_SELL')
    where id = v_tx_id;
  end if;

  -- Build transaction people from every entered buyer/seller, with legacy single-name fields as fallback.
  delete from public.dv_accounting_transaction_people where transaction_id = v_tx_id;
  for v_person in
    select value from jsonb_array_elements(
      case when jsonb_typeof(p->'buyers')='array' and jsonb_array_length(p->'buyers')>0
        then p->'buyers'
        when nullif(trim(coalesce(p->>'buyer_name','')),'') is not null
        then jsonb_build_array(jsonb_build_object('first_name',split_part(trim(p->>'buyer_name'),' ',1),'last_name',nullif(substr(trim(p->>'buyer_name'),length(split_part(trim(p->>'buyer_name'),' ',1))+2),''),'email',p->>'buyer_email','phone',p->>'buyer_phone','company_name',p->>'buyer_company'))
        else '[]'::jsonb end
    )
  loop
    insert into public.dv_accounting_transaction_people(transaction_id,person_type,first_name,last_name,email,phone,company_name)
    values(v_tx_id,'BUYER',coalesce(v_person->>'first_name',''),coalesce(v_person->>'last_name',''),nullif(v_person->>'email',''),nullif(v_person->>'phone',''),nullif(v_person->>'company_name',''));
  end loop;

  for v_person in
    select value from jsonb_array_elements(
      case when jsonb_typeof(p->'sellers')='array' and jsonb_array_length(p->'sellers')>0
        then p->'sellers'
        when nullif(trim(coalesce(p->>'seller_name','')),'') is not null
        then jsonb_build_array(jsonb_build_object('first_name',split_part(trim(p->>'seller_name'),' ',1),'last_name',nullif(substr(trim(p->>'seller_name'),length(split_part(trim(p->>'seller_name'),' ',1))+2),''),'email',p->>'seller_email','phone',p->>'seller_phone','company_name',p->>'seller_company'))
        else '[]'::jsonb end
    )
  loop
    insert into public.dv_accounting_transaction_people(transaction_id,person_type,first_name,last_name,email,phone,company_name)
    values(v_tx_id,'SELLER',coalesce(v_person->>'first_name',''),coalesce(v_person->>'last_name',''),nullif(v_person->>'email',''),nullif(v_person->>'phone',''),nullif(v_person->>'company_name',''));
  end loop;

  -- Lawyer data is stored as people too, so the transaction tabs and reports can display it.
  for v_type, v_name in
    select x.person_type, nullif(trim(coalesce(p->>x.name_key,'')),'')
    from (values ('BUYER_SOLICITOR','buyer_lawyer_name'),('SELLER_SOLICITOR','seller_lawyer_name')) as x(person_type,name_key)
  loop
    if v_name is not null then
      if v_type='BUYER_SOLICITOR' then
        insert into public.dv_accounting_transaction_people(transaction_id,person_type,first_name,last_name,legal_name,law_firm,email,phone,fax,address,province)
        values(v_tx_id,v_type,split_part(v_name,' ',1),nullif(substr(v_name,length(split_part(v_name,' ',1))+2),''),v_name,nullif(p->>'buyer_lawyer_firm',''),nullif(p->>'buyer_lawyer_email',''),nullif(p->>'buyer_lawyer_phone',''),nullif(p->>'buyer_lawyer_fax',''),nullif(p->>'buyer_lawyer_address',''),'ON');
      else
        insert into public.dv_accounting_transaction_people(transaction_id,person_type,first_name,last_name,legal_name,law_firm,email,phone,fax,address,province)
        values(v_tx_id,v_type,split_part(v_name,' ',1),nullif(substr(v_name,length(split_part(v_name,' ',1))+2),''),v_name,nullif(p->>'seller_lawyer_firm',''),nullif(p->>'seller_lawyer_email',''),nullif(p->>'seller_lawyer_phone',''),nullif(p->>'seller_lawyer_fax',''),nullif(p->>'seller_lawyer_address',''),'ON');
      end if;
    end if;
  end loop;

  -- Preserve commission-term row IDs and synchronize only represented sides.
  -- For a linked representation group, use each submission's own side-specific terms.
  for v_commission_side in
    select sub.representation_side, sub.payload
    from public.dv_accounting_agent_trade_submissions sub
    where (
      s.representation_group_id is not null
      and sub.representation_group_id = s.representation_group_id
    ) or sub.id = s.id
    order by sub.created_at
  loop
    v_source_payload := coalesce(v_commission_side.payload, '{}'::jsonb);
    v_source_side := upper(coalesce(
      nullif(trim(v_commission_side.representation_side), ''),
      nullif(trim(v_source_payload->>'representation_side'), ''),
      nullif(trim(v_source_payload->>'side'), ''),
      'BUYER'
    ));
    v_side := case v_source_side
      when 'SELLER' then 'LISTING'
      when 'LANDLORD' then 'LISTING'
      when 'LISTING' then 'LISTING'
      when 'TENANT' then 'BUYER'
      when 'BUYER' then 'BUYER'
      else 'BUYER'
    end;

    v_basis := upper(coalesce(nullif(trim(v_source_payload->>'commission_basis'), ''), 'PERCENT'));
    if v_side = 'LISTING' then
      v_percent := coalesce(nullif(v_source_payload->>'listing_commission_percent', '')::numeric, 0);
      v_commission := case
        when v_basis = 'AMOUNT' then coalesce(
          nullif(v_source_payload->>'listing_commission_amount', '')::numeric,
          case when s.representation_group_id is null and v_source_side in ('SELLER', 'LANDLORD', 'LISTING')
            then nullif(v_source_payload->>'gross_commission', '')::numeric end,
          0
        )
        when coalesce(nullif(v_source_payload->>'sale_price', '')::numeric, 0) > 0 and v_percent > 0
          then round((v_source_payload->>'sale_price')::numeric * v_percent / 100, 2)
        else coalesce(
          nullif(v_source_payload->>'listing_commission_amount', '')::numeric,
          case when s.representation_group_id is null and v_source_side in ('SELLER', 'LANDLORD', 'LISTING')
            then nullif(v_source_payload->>'gross_commission', '')::numeric end,
          0
        )
      end;
    else
      v_percent := coalesce(nullif(v_source_payload->>'coop_commission_percent', '')::numeric, 0);
      v_commission := case
        when v_basis = 'AMOUNT' then coalesce(
          nullif(v_source_payload->>'coop_commission_amount', '')::numeric,
          case when s.representation_group_id is null and v_source_side in ('BUYER', 'TENANT')
            then nullif(v_source_payload->>'gross_commission', '')::numeric end,
          0
        )
        when coalesce(nullif(v_source_payload->>'sale_price', '')::numeric, 0) > 0 and v_percent > 0
          then round((v_source_payload->>'sale_price')::numeric * v_percent / 100, 2)
        else coalesce(
          nullif(v_source_payload->>'coop_commission_amount', '')::numeric,
          case when s.representation_group_id is null and v_source_side in ('BUYER', 'TENANT')
            then nullif(v_source_payload->>'gross_commission', '')::numeric end,
          0
        )
      end;
    end if;

    select commission.id
    into v_existing_commission_id
    from public.dv_accounting_transaction_commissions commission
    where commission.transaction_id = v_tx_id
      and commission.side = v_side
    order by commission.created_at, commission.id
    limit 1
    for update;

    if v_existing_commission_id is not null then
      update public.dv_accounting_transaction_commissions
      set commission_method = v_basis,
          direction = 'RECEIVABLE',
          settlement_direction = 'RECEIVABLE',
          commission_percent = case when v_basis = 'PERCENT' then v_percent else null end,
          commission_amount = round(coalesce(v_commission, 0), 2),
          gross_commission = round(coalesce(v_commission, 0), 2),
          calculation_type = v_basis,
          rate = case when v_basis = 'PERCENT' then coalesce(v_percent, 0) else 0 end,
          amount = round(coalesce(v_commission, 0), 2),
          notes = nullif(v_source_payload->>'notes', ''),
          updated_at = now()
      where id = v_existing_commission_id;
    elsif coalesce(v_commission, 0) > 0 or coalesce(v_percent, 0) > 0 then
      insert into public.dv_accounting_transaction_commissions(
        transaction_id, side, commission_method, commission_percent, commission_amount,
        gross_commission, direction, settlement_direction, calculation_type, rate, amount, notes
      ) values (
        v_tx_id, v_side, v_basis,
        case when v_basis = 'PERCENT' then v_percent else null end,
        round(coalesce(v_commission, 0), 2),
        round(coalesce(v_commission, 0), 2),
        'RECEIVABLE', 'RECEIVABLE', v_basis,
        case when v_basis = 'PERCENT' then coalesce(v_percent, 0) else 0 end,
        round(coalesce(v_commission, 0), 2),
        nullif(v_source_payload->>'notes', '')
      );
    end if;
    v_existing_commission_id := null;
  end loop;

  -- Store the opposite-side brokerage and agent contact details.
  delete from public.dv_accounting_transaction_outside_brokers where transaction_id=v_tx_id;
  if nullif(trim(coalesce(p->>'listing_brokerage_name',p->>'buyer_brokerage_name','')),'') is not null then
    insert into public.dv_accounting_transaction_outside_brokers(
      transaction_id,brokerage_name,brokerage_phone,brokerage_fax,agent_name,agent_email,
      brokerage_address,brokerage_city,brokerage_province,brokerage_postal_code,
      company_name,phone,fax,address,city,province,postal_code,notes
    ) values (
      v_tx_id,coalesce(nullif(p->>'listing_brokerage_name',''),nullif(p->>'buyer_brokerage_name','')),
      coalesce(nullif(p->>'listing_brokerage_phone',''),nullif(p->>'buyer_brokerage_phone','')),
      coalesce(nullif(p->>'listing_brokerage_fax',''),nullif(p->>'buyer_brokerage_fax','')),
      coalesce(nullif(p->>'listing_agent_name',''),nullif(p->>'buyer_agent_name','')),
      coalesce(nullif(p->>'listing_agent_email',''),nullif(p->>'buyer_agent_email','')),
      coalesce(nullif(p->>'listing_brokerage_address',''),nullif(p->>'buyer_brokerage_address','')),
      coalesce(nullif(p->>'listing_brokerage_city',''),nullif(p->>'buyer_brokerage_city','')),
      coalesce(nullif(p->>'listing_brokerage_province',''),nullif(p->>'buyer_brokerage_province',''),'ON'),
      coalesce(nullif(p->>'listing_brokerage_postal_code',''),nullif(p->>'buyer_brokerage_postal_code','')),
      coalesce(nullif(p->>'listing_brokerage_name',''),nullif(p->>'buyer_brokerage_name','')),
      coalesce(nullif(p->>'listing_brokerage_phone',''),nullif(p->>'buyer_brokerage_phone','')),
      coalesce(nullif(p->>'listing_brokerage_fax',''),nullif(p->>'buyer_brokerage_fax','')),
      coalesce(nullif(p->>'listing_brokerage_address',''),nullif(p->>'buyer_brokerage_address','')),
      coalesce(nullif(p->>'listing_brokerage_city',''),nullif(p->>'buyer_brokerage_city','')),
      coalesce(nullif(p->>'listing_brokerage_province',''),nullif(p->>'buyer_brokerage_province',''),'ON'),
      coalesce(nullif(p->>'listing_brokerage_postal_code',''),nullif(p->>'buyer_brokerage_postal_code','')),
      nullif(p->>'notes','')
    );
  end if;

  -- Rebuild conditions from the submission only while the linked transaction is a draft.
  delete from public.dv_accounting_transaction_conditions where transaction_id=v_tx_id;
  for v_condition in select value from jsonb_array_elements(coalesce(p->'conditions','[]'::jsonb))
  loop
    insert into public.dv_accounting_transaction_conditions(
      transaction_id,condition_type,description,due_date,met_date,status,notes,item_type,due_for
    ) values (
      v_tx_id,
      coalesce(nullif(v_condition->>'condition_id',''),'CONDITION'),
      coalesce(nullif(v_condition->>'label',''),nullif(v_condition->>'condition',''),nullif(v_condition->>'description',''),'Condition'),
      nullif(v_condition->>'due_date','')::date,
      nullif(v_condition->>'met_date','')::date,
      case when coalesce((v_condition->>'met')::boolean,false) then 'MET' else 'OPEN' end,
      nullif(v_condition->>'notes',''),
      'CONDITION','BOTH'
    );
  end loop;

  update public.dv_accounting_agent_trade_submissions
  set transaction_id=v_tx_id,updated_at=now()
  where id=s.id;
  return v_tx_id;
end;
$function$
;
commit;
