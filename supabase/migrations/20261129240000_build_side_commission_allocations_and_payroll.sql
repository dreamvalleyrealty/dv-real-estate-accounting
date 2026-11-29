-- Build auditable side allocations at commission approval and create one payroll row per agent.
-- Each agent's commission is aggregated across both represented sides before fee calculation.
begin;

create or replace function public.dv_accounting_prepare_commission_allocations(p_transaction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  t public.dv_accounting_transactions%rowtype;
  v_has_representatives boolean := false;
  v_party_side text;
  v_side text;
  v_rep_count integer;
  v_null_percent_count integer;
  v_percent_total numeric(12,4);
  v_primary_agent_id uuid;
  v_shared_agent_count integer;
  v_agent record;
  v_calc jsonb;
  v_agent_gross numeric(14,2);
  v_agent_share numeric(14,2);
  v_brokerage_share numeric(14,2);
  v_transaction_deductions numeric(14,2);
  v_row record;
  v_row_count integer;
  v_row_index integer;
  v_allocated_agent_share numeric(14,2);
  v_allocated_brokerage_share numeric(14,2);
  v_allocated_deductions numeric(14,2);
  v_row_agent_share numeric(14,2);
  v_row_brokerage_share numeric(14,2);
  v_row_deductions numeric(14,2);
  v_total_gross numeric(14,2) := 0;
  v_total_hst numeric(14,2) := 0;
  v_total_agent_payable numeric(14,2) := 0;
  v_as_of date;
  v_legacy_gross numeric(14,2) := 0;
begin
  if auth.uid() is null or not public.dv_accounting_is_trade_admin() then
    raise exception 'Only a signed-in trade administrator can prepare commission allocations';
  end if;

  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found';
  end if;

  if exists (
    select 1
    from public.dv_accounting_commissions c
    where c.transaction_id = t.id
      and upper(coalesce(c.status, '')) = 'PAID'
  ) then
    raise exception 'This transaction already has a paid commission. Use the paid-commission correction workflow.';
  end if;

  if exists (
    select 1
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'POSTED'
  ) then
    raise exception 'A posted agent allocation cannot be recalculated. Use the paid-commission correction workflow.';
  end if;

  if exists (
    select 1
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'APPROVED'
  ) then
    if upper(coalesce(t.commission_payroll_status, '')) = 'RETURNED'
       or (upper(coalesce(t.status, '')) in ('FINALIZED', 'CLOSED')
           and upper(coalesce(t.commission_payroll_status, '')) = 'NOT_READY') then
      update public.dv_accounting_commission_allocations
      set status = 'VOID'
      where transaction_id = t.id
        and status = 'APPROVED';
    else
      raise exception 'Commission allocations have already been approved. Return the commission to the transaction before changing its allocation.';
    end if;
  end if;

  delete from public.dv_accounting_commission_allocations
  where transaction_id = t.id
    and status = 'DRAFT';

  select exists (
    select 1
    from public.dv_accounting_transaction_representatives r
    where r.transaction_id = t.id
  ) into v_has_representatives;

  if v_has_representatives then
    select count(*) filter (where r.is_primary),
           (array_agg(r.agent_id order by r.created_at, r.id) filter (where r.is_primary))[1]
    into v_rep_count, v_primary_agent_id
    from public.dv_accounting_transaction_representatives r
    where r.transaction_id = t.id;

    if v_rep_count <> 1 or v_primary_agent_id is null then
      raise exception 'Exactly one primary agent must be selected across the represented sides.';
    end if;

    select count(*)
    into v_shared_agent_count
    from (
      select buyer.agent_id
      from public.dv_accounting_transaction_representatives buyer
      join public.dv_accounting_transaction_representatives seller
        on seller.transaction_id = buyer.transaction_id
       and seller.agent_id = buyer.agent_id
      where buyer.transaction_id = t.id
        and buyer.party_side in ('BUYER', 'TENANT')
        and seller.party_side in ('SELLER', 'LANDLORD')
    ) shared_agents;

    if v_shared_agent_count > 0
       and coalesce(t.same_agent_commission_mode, '') not in ('SINGLE_ALLOCATION', 'SEPARATE_ALLOCATIONS') then
      raise exception 'Choose how to record the same agent representing both sides.';
    end if;

    for v_side in
      select distinct upper(tc.side)
      from public.dv_accounting_transaction_commissions tc
      where tc.transaction_id = t.id
        and upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE'
        and coalesce(tc.amount, 0) > 0
    loop
      v_party_side := case
        when t.transaction_type = 'LEASE' and v_side = 'BUYER' then 'TENANT'
        when t.transaction_type = 'LEASE' and v_side = 'LISTING' then 'LANDLORD'
        when v_side = 'BUYER' then 'BUYER'
        else 'SELLER'
      end;

      select count(*),
             count(*) filter (where r.allocation_percent is null),
             coalesce(sum(r.allocation_percent), 0)
      into v_rep_count, v_null_percent_count, v_percent_total
      from public.dv_accounting_transaction_representatives r
      where r.transaction_id = t.id
        and r.party_side = v_party_side;

      if v_rep_count = 0 then
        raise exception 'No agent is assigned to the % side, which has commission payable to Dream Valley.', v_party_side;
      end if;
      if v_null_percent_count > 0 or abs(v_percent_total - 100) > 0.0001 then
        raise exception 'The % side agent allocations must total exactly 100%%.', v_party_side;
      end if;
    end loop;

    with term_assignments as (
      select
        tc.id as commission_term_id,
        tc.side as commission_side,
        tc.amount as term_gross,
        tc.hst_amount as term_hst,
        r.agent_id,
        r.party_side,
        r.allocation_percent,
        r.created_at as representative_created_at,
        r.id as representative_id,
        row_number() over (partition by tc.id order by r.created_at, r.id) as row_number_in_term,
        count(*) over (partition by tc.id) as rows_in_term,
        sum(round(tc.amount * r.allocation_percent / 100, 2)) over (partition by tc.id) as rounded_term_total,
        sum(round(tc.amount * r.allocation_percent / 100, 2)) over (
          partition by tc.id
          order by r.created_at, r.id
          rows between unbounded preceding and 1 preceding
        ) as rounded_before
      from public.dv_accounting_transaction_commissions tc
      join public.dv_accounting_transaction_representatives r
        on r.transaction_id = tc.transaction_id
       and r.party_side = case
         when t.transaction_type = 'LEASE' and tc.side = 'BUYER' then 'TENANT'
         when t.transaction_type = 'LEASE' and tc.side = 'LISTING' then 'LANDLORD'
         when tc.side = 'BUYER' then 'BUYER'
         else 'SELLER'
       end
      where tc.transaction_id = t.id
        and upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE'
        and coalesce(tc.amount, 0) > 0
    ),
    raw_allocations as (
      select
        commission_term_id,
        commission_side,
        agent_id,
        party_side,
        allocation_percent,
        case
          when row_number_in_term = rows_in_term
            then round(term_gross, 2) - coalesce(rounded_before, 0)
          else round(term_gross * allocation_percent / 100, 2)
        end as allocated_gross,
        term_hst
      from term_assignments
    ),
    agent_side_presence as (
      select agent_id, count(distinct party_side) > 1 as represents_both_sides
      from raw_allocations
      group by agent_id
    ),
    allocation_groups as (
      select
        raw.agent_id,
        case
          when t.same_agent_commission_mode = 'SINGLE_ALLOCATION'
           and presence.represents_both_sides then 'BOTH'
          else min(raw.party_side)
        end as represented_side,
        case
          when t.same_agent_commission_mode = 'SINGLE_ALLOCATION'
           and presence.represents_both_sides then null
          else (array_agg(raw.commission_term_id order by raw.commission_term_id))[1]
        end as commission_term_id,
        case
          when t.same_agent_commission_mode = 'SINGLE_ALLOCATION'
           and presence.represents_both_sides then null
          else max(raw.allocation_percent)
        end as allocation_percent,
        round(sum(raw.allocated_gross), 2) as gross_commission,
        jsonb_build_object(
          'side_allocations',
          jsonb_agg(jsonb_build_object(
            'represented_side', raw.party_side,
            'commission_side', raw.commission_side,
            'commission_term_id', raw.commission_term_id,
            'allocation_percent', raw.allocation_percent,
            'gross_commission', raw.allocated_gross
          ) order by raw.party_side)
        ) as calculation_snapshot
      from raw_allocations raw
      join agent_side_presence presence on presence.agent_id = raw.agent_id
      group by raw.agent_id, presence.represents_both_sides
    )
    insert into public.dv_accounting_commission_allocations (
      transaction_id, agent_id, represented_side, allocation_number,
      commission_term_id, allocation_percent, gross_commission,
      brokerage_share, agent_share, transaction_deductions,
      status, calculation_snapshot, approved_at, approved_by
    )
    select
      t.id,
      grouped.agent_id,
      grouped.represented_side,
      coalesce((
        select max(previous.allocation_number) + 1
        from public.dv_accounting_commission_allocations previous
        where previous.transaction_id = t.id
          and previous.agent_id = grouped.agent_id
          and previous.represented_side = grouped.represented_side
      ), 1),
      grouped.commission_term_id,
      grouped.allocation_percent,
      grouped.gross_commission,
      0,
      0,
      0,
      'APPROVED',
      grouped.calculation_snapshot,
      now(),
      auth.uid()
    from allocation_groups grouped;

    if not exists (
      select 1
      from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id
    ) and coalesce(t.gross_commission, 0) > 0 then
      raise exception 'No commission terms were available to allocate. Review the side commission terms before approval.';
    end if;

    if not exists (
      select 1
      from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id
        and a.agent_id = v_primary_agent_id
        and a.status = 'APPROVED'
    ) then
      raise exception 'The primary Deal Agent must receive a positive commission allocation on at least one represented side.';
    end if;
  else
    -- Legacy transactions retain their existing single-agent side and commission amount.
    v_party_side := case
      when t.transaction_type = 'LEASE' and upper(coalesce(t.side, '')) in ('SELLER', 'LANDLORD', 'LISTING') then 'LANDLORD'
      when t.transaction_type = 'LEASE' then 'TENANT'
      when upper(coalesce(t.side, '')) in ('SELLER', 'LANDLORD', 'LISTING') then 'SELLER'
      else 'BUYER'
    end;

    select round(coalesce(sum(tc.amount), 0), 2)
    into v_legacy_gross
    from public.dv_accounting_transaction_commissions tc
    where tc.transaction_id = t.id
      and tc.side = case when v_party_side in ('SELLER', 'LANDLORD') then 'LISTING' else 'BUYER' end
      and upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE';

    v_legacy_gross := coalesce(nullif(v_legacy_gross, 0), round(coalesce(t.gross_commission, 0), 2));

    if v_legacy_gross > 0 then
      if t.agent_id is null then
        raise exception 'Assign a deal agent before approving this commission.';
      end if;

      insert into public.dv_accounting_commission_allocations (
        transaction_id, agent_id, represented_side, allocation_number,
        commission_term_id, allocation_percent, gross_commission,
        status, calculation_snapshot, approved_at, approved_by
      )
      select
        t.id,
        t.agent_id,
        v_party_side,
        coalesce((select max(previous.allocation_number) + 1 from public.dv_accounting_commission_allocations previous where previous.transaction_id = t.id and previous.agent_id = t.agent_id and previous.represented_side = v_party_side), 1),
        tc.id,
        100,
        round(tc.amount, 2),
        'APPROVED',
        jsonb_build_object('legacy_single_agent', true, 'commission_term_id', tc.id),
        now(),
        auth.uid()
      from public.dv_accounting_transaction_commissions tc
      where tc.transaction_id = t.id
        and tc.side = case when v_party_side in ('SELLER', 'LANDLORD') then 'LISTING' else 'BUYER' end
        and upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE'
        and coalesce(tc.amount, 0) > 0
      limit 1;

      if not exists (
        select 1 from public.dv_accounting_commission_allocations a
        where a.transaction_id = t.id
      ) then
        insert into public.dv_accounting_commission_allocations (
          transaction_id, agent_id, represented_side, allocation_number,
          allocation_percent, gross_commission, status, calculation_snapshot,
          approved_at, approved_by
        ) values (
          t.id, t.agent_id, v_party_side, coalesce((select max(previous.allocation_number) + 1 from public.dv_accounting_commission_allocations previous where previous.transaction_id = t.id and previous.agent_id = t.agent_id and previous.represented_side = v_party_side), 1), 100,
          v_legacy_gross, 'APPROVED',
          jsonb_build_object('legacy_single_agent', true, 'source', 'transaction commission total'),
          now(), auth.uid()
        );
      end if;
    end if;
  end if;

  for v_agent in
    select a.agent_id, round(sum(a.gross_commission), 2) as gross_commission
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'APPROVED'
    group by a.agent_id
    order by a.agent_id
  loop
    v_agent_gross := v_agent.gross_commission;
    v_calc := public.dv_accounting_calculate_commission_fees(
      v_agent.agent_id, t.id, v_agent_gross, coalesce(t.transaction_date, t.close_date, current_date)
    );
    v_agent_share := least(v_agent_gross, greatest(round(coalesce((v_calc->>'agent_share')::numeric, 0), 2), 0));
    v_brokerage_share := greatest(round(v_agent_gross - v_agent_share, 2), 0);
    v_transaction_deductions := round(
      coalesce((v_calc->>'admin_fee')::numeric, 0)
      + coalesce((v_calc->>'lead_fee')::numeric, 0),
      2
    );

    if v_transaction_deductions > v_agent_share + 0.005 then
      raise exception 'Transaction fees exceed the agent commission for agent %. Review the commission split and fee settings before approval.', v_agent.agent_id;
    end if;

    select count(*) into v_row_count
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.agent_id = v_agent.agent_id
      and a.status = 'APPROVED';

    v_row_index := 0;
    v_allocated_agent_share := 0;
    v_allocated_brokerage_share := 0;
    v_allocated_deductions := 0;

    for v_row in
      select a.id, a.gross_commission
      from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id
        and a.agent_id = v_agent.agent_id
        and a.status = 'APPROVED'
      order by a.represented_side, a.id
    loop
      v_row_index := v_row_index + 1;

      if v_row_index = v_row_count then
        v_row_agent_share := round(v_agent_share - v_allocated_agent_share, 2);
        v_row_brokerage_share := round(v_brokerage_share - v_allocated_brokerage_share, 2);
        v_row_deductions := round(v_transaction_deductions - v_allocated_deductions, 2);
      else
        v_row_agent_share := round(v_agent_share * v_row.gross_commission / nullif(v_agent_gross, 0), 2);
        v_row_brokerage_share := round(v_brokerage_share * v_row.gross_commission / nullif(v_agent_gross, 0), 2);
        v_row_deductions := round(v_transaction_deductions * v_row.gross_commission / nullif(v_agent_gross, 0), 2);
      end if;

      update public.dv_accounting_commission_allocations
      set brokerage_share = v_row_brokerage_share,
          agent_share = v_row_agent_share,
          transaction_deductions = v_row_deductions,
          calculation_snapshot = calculation_snapshot || jsonb_build_object(
            'agent_gross_total', v_agent_gross,
            'agent_fee_calculation', v_calc
          )
      where id = v_row.id;

      v_allocated_agent_share := v_allocated_agent_share + v_row_agent_share;
      v_allocated_brokerage_share := v_allocated_brokerage_share + v_row_brokerage_share;
      v_allocated_deductions := v_allocated_deductions + v_row_deductions;
    end loop;
  end loop;

  select round(coalesce(sum(a.gross_commission), 0), 2),
         round(coalesce(sum(a.agent_share - a.transaction_deductions), 0), 2)
  into v_total_gross, v_total_agent_payable
  from public.dv_accounting_commission_allocations a
  where a.transaction_id = t.id
    and a.status = 'APPROVED';

  select round(coalesce(sum(tc.hst_amount), 0), 2)
  into v_total_hst
  from public.dv_accounting_transaction_commissions tc
  where tc.transaction_id = t.id
    and upper(coalesce(tc.settlement_direction, tc.direction, 'RECEIVABLE')) = 'RECEIVABLE';

  update public.dv_accounting_transactions
  set gross_commission = v_total_gross,
      hst_amount = v_total_hst,
      agent_commission = v_total_agent_payable,
      commission_approved_amount = v_total_gross,
      commission_approved_agent_payable = v_total_agent_payable
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'gross_commission', v_total_gross,
    'hst_amount', v_total_hst,
    'agent_payable', v_total_agent_payable,
    'allocation_count', (
      select count(*) from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id and a.status = 'APPROVED'
    )
  );
end;
$function$;

create or replace function public.dv_accounting_approve_transaction_commission(
  p_transaction_id uuid,
  p_no_commission_confirmed boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  t public.dv_accounting_transactions%rowtype;
  v_result jsonb;
  v_approved_amount numeric(14,2);
  v_agent_payable numeric(14,2);
begin
  if auth.uid() is null or not public.dv_accounting_is_trade_admin() then
    raise exception 'Only a signed-in trade administrator can approve transaction commission';
  end if;

  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found';
  end if;

  if t.status not in ('DRAFT', 'OPEN') then
    raise exception 'Only draft or open transactions can have commission approved';
  end if;

  if coalesce(t.commission_approved, false) then
    raise exception 'Commission has already been approved for this transaction';
  end if;

  v_result := public.dv_accounting_prepare_commission_allocations(t.id);
  v_approved_amount := coalesce((v_result->>'gross_commission')::numeric, 0);
  v_agent_payable := coalesce((v_result->>'agent_payable')::numeric, 0);

  if v_approved_amount <= 0 and not coalesce(p_no_commission_confirmed, false) then
    raise exception 'Confirm that this transaction has no commission before approval';
  end if;

  update public.dv_accounting_transactions
  set status = 'OPEN',
      commission_approved = true,
      commission_approved_at = coalesce(commission_approved_at, now()),
      commission_approved_amount = v_approved_amount,
      commission_approved_agent_payable = v_agent_payable
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'status', 'OPEN',
    'approved_amount', v_approved_amount,
    'agent_payable', v_agent_payable,
    'no_commission_confirmed', coalesce(p_no_commission_confirmed, false),
    'allocations', coalesce(v_result->'allocation_count', to_jsonb(0))
  );
end;
$function$;

create or replace function public.dv_accounting_close_transaction_internal(p_transaction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  t public.dv_accounting_transactions%rowtype;
  v_commission_id uuid;
  v_primary_agent_id uuid;
  v_agent record;
  v_existing_commission_id uuid;
  agent_amt numeric(14,2);
  gross_amt numeric(14,2);
  v_payroll_status text;
  v_returned_count integer := 0;
  v_has_allocations boolean := false;
begin
  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found';
  end if;
  if t.status <> 'FINALIZED' then
    raise exception 'Finalize the transaction accounting before closing it';
  end if;
  if not coalesce(t.commission_approved, false) then
    raise exception 'Commission amount must be approved before closing the transaction';
  end if;
  if t.close_date is null then
    raise exception 'Close date is required before closing the transaction';
  end if;

  select exists (
    select 1
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'APPROVED'
  ) into v_has_allocations;

  if v_has_allocations then
    select r.agent_id into v_primary_agent_id
    from public.dv_accounting_transaction_representatives r
    where r.transaction_id = t.id
      and r.is_primary is true
    order by r.created_at, r.id
    limit 1;

    if v_primary_agent_id is null then
      v_primary_agent_id := t.agent_id;
    end if;

    for v_agent in
      select a.agent_id,
             round(sum(a.gross_commission), 2) as gross_commission,
             round(sum(a.agent_share), 2) as agent_share
      from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id
        and a.status = 'APPROVED'
      group by a.agent_id
      order by a.agent_id
    loop
      if exists (
        select 1 from public.dv_accounting_commissions c
        where c.transaction_id = t.id
          and c.agent_id = v_agent.agent_id
          and upper(coalesce(c.status, '')) = 'PAID'
      ) then
        raise exception 'Agent % already has a paid commission for this transaction. Use the correction workflow.', v_agent.agent_id;
      end if;

      select c.id into v_existing_commission_id
      from public.dv_accounting_commissions c
      where c.transaction_id = t.id
        and c.agent_id = v_agent.agent_id
        and upper(coalesce(c.status, '')) not in ('PAID', 'VOID')
      order by c.created_at, c.id
      limit 1
      for update;

      if v_existing_commission_id is not null then
        update public.dv_accounting_commissions
        set status = 'UNPAID',
            gross_commission = v_agent.gross_commission,
            brokerage_share = greatest(round(v_agent.gross_commission - v_agent.agent_share, 2), 0),
            agent_share = v_agent.agent_share
        where id = v_existing_commission_id;
      else
        insert into public.dv_accounting_commissions (
          transaction_id, agent_id, gross_commission, brokerage_share, agent_share, status
        ) values (
          t.id, v_agent.agent_id, v_agent.gross_commission,
          greatest(round(v_agent.gross_commission - v_agent.agent_share, 2), 0),
          v_agent.agent_share, 'UNPAID'
        ) returning id into v_existing_commission_id;
      end if;

      update public.dv_accounting_commissions
      set status = 'RETURNED'
      where transaction_id = t.id
        and agent_id = v_agent.agent_id
        and id <> v_existing_commission_id
        and upper(coalesce(status, '')) not in ('PAID', 'RETURNED', 'VOID');

      if v_agent.agent_id = v_primary_agent_id then
        v_commission_id := v_existing_commission_id;
      end if;
    end loop;

    update public.dv_accounting_commissions c
    set status = 'RETURNED'
    where c.transaction_id = t.id
      and upper(coalesce(c.status, '')) not in ('PAID', 'RETURNED')
      and not exists (
        select 1
        from public.dv_accounting_commission_allocations a
        where a.transaction_id = t.id
          and a.agent_id = c.agent_id
          and a.status = 'APPROVED'
      );

    if v_commission_id is null then
      select c.id into v_commission_id
      from public.dv_accounting_commissions c
      where c.transaction_id = t.id
      order by case when c.agent_id = v_primary_agent_id then 0 else 1 end, c.created_at, c.id
      limit 1;
    end if;
  else
    if t.agent_id is null then
      raise exception 'Deal agent is required before closing the transaction';
    end if;

    gross_amt := coalesce(t.commission_approved_amount, t.gross_commission, 0);
    agent_amt := coalesce(t.commission_approved_agent_payable, t.agent_commission, 0);
    v_commission_id := t.commission_id;

    if v_commission_id is null then
      select id into v_commission_id
      from public.dv_accounting_commissions
      where transaction_id = t.id
      order by id
      limit 1
      for update;

      if v_commission_id is null then
        insert into public.dv_accounting_commissions (
          transaction_id, agent_id, gross_commission, brokerage_share, agent_share, status
        ) values (
          t.id, t.agent_id, gross_amt, greatest(gross_amt - agent_amt, 0), agent_amt, 'UNPAID'
        ) returning id into v_commission_id;
      else
        update public.dv_accounting_commissions
        set status = case when upper(coalesce(status, '')) = 'PAID' then status else 'UNPAID' end,
            agent_id = t.agent_id,
            gross_commission = gross_amt,
            brokerage_share = greatest(gross_amt - agent_amt, 0),
            agent_share = agent_amt
        where id = v_commission_id;
      end if;
    else
      update public.dv_accounting_commissions
      set status = case when upper(coalesce(status, '')) = 'PAID' then status else 'UNPAID' end,
          agent_id = t.agent_id,
          gross_commission = gross_amt,
          brokerage_share = greatest(gross_amt - agent_amt, 0),
          agent_share = agent_amt
      where id = v_commission_id;
    end if;
  end if;

  select count(*) filter (where upper(coalesce(c.status, '')) = 'PAID'),
         count(*) filter (where upper(coalesce(c.status, '')) not in ('PAID', 'VOID')),
         count(*) filter (where upper(coalesce(c.status, '')) = 'RETURNED')
  into agent_amt, gross_amt, v_returned_count
  from public.dv_accounting_commissions c
  where c.transaction_id = t.id;

  v_payroll_status := case
    when agent_amt > 0 and gross_amt = 0 then 'PAID'
    when v_returned_count > 0 then 'RETURNED'
    else 'NOT_READY'
  end;

  update public.dv_accounting_transactions
  set status = 'CLOSED',
      closed_at = coalesce(closed_at, now()),
      closed_by = auth.uid(),
      commission_payroll_status = v_payroll_status,
      commission_id = v_commission_id
  where id = t.id;

  if coalesce(t.ar_payment_received, false)
     and coalesce(t.ar_payment_amount, 0) > 0
     and t.ar_payment_bank_account_id is not null
     and not exists (
       select 1
       from public.dv_accounting_trust_transactions tt
       where tt.transaction_id = t.id
         and tt.trust_account_type = 'COMMISSION_TRUST'
         and tt.direction = 'DEPOSIT'
         and tt.description like 'Commission AR receipt%'
     )
  then
    perform public.dv_accounting_post_trust_transaction(
      t.company_id, t.ar_payment_bank_account_id, t.id,
      coalesce(t.ar_payment_received_date, current_date),
      'COMMISSION_TRUST', 'DEPOSIT',
      coalesce(nullif(t.client_name, ''), t.transaction_number),
      t.transaction_number, 'Commission AR receipt — ' || t.transaction_number,
      t.ar_payment_amount, null
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'commission_id', v_commission_id,
    'commission_payroll_status', v_payroll_status,
    'agent_payable', coalesce(t.commission_approved_agent_payable, t.agent_commission, 0)
  );
end;
$function$;


create or replace function public.dv_accounting_sync_commission_records_from_allocations(p_transaction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  t public.dv_accounting_transactions%rowtype;
  v_agent record;
  v_existing_commission_id uuid;
  v_primary_agent_id uuid;
  v_primary_commission_id uuid;
  v_updated_count integer := 0;
begin
  if auth.uid() is null or not public.dv_accounting_is_trade_admin() then
    raise exception 'Only a signed-in trade administrator can synchronize returned commission allocations';
  end if;

  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;
  if not found then
    raise exception 'Transaction not found';
  end if;

  if exists (
    select 1 from public.dv_accounting_commissions c
    where c.transaction_id = t.id
      and upper(coalesce(c.status, '')) = 'PAID'
  ) then
    raise exception 'A paid agent commission exists for this transaction. Use the paid-commission correction workflow.';
  end if;

  if not exists (
    select 1 from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'APPROVED'
  ) then
    raise exception 'No approved side allocations are available to synchronize.';
  end if;

  select r.agent_id into v_primary_agent_id
  from public.dv_accounting_transaction_representatives r
  where r.transaction_id = t.id
    and r.is_primary is true
  order by r.created_at, r.id
  limit 1;
  v_primary_agent_id := coalesce(v_primary_agent_id, t.agent_id);

  for v_agent in
    select a.agent_id,
           round(sum(a.gross_commission), 2) as gross_commission,
           round(sum(a.brokerage_share), 2) as brokerage_share,
           round(sum(a.agent_share), 2) as agent_share
    from public.dv_accounting_commission_allocations a
    where a.transaction_id = t.id
      and a.status = 'APPROVED'
    group by a.agent_id
    order by a.agent_id
  loop
    select c.id into v_existing_commission_id
    from public.dv_accounting_commissions c
    where c.transaction_id = t.id
      and c.agent_id = v_agent.agent_id
      and upper(coalesce(c.status, '')) not in ('PAID', 'VOID')
    order by c.created_at, c.id
    limit 1
    for update;

    if v_existing_commission_id is not null then
      update public.dv_accounting_commissions
      set status = 'RETURNED',
          gross_commission = v_agent.gross_commission,
          brokerage_share = v_agent.brokerage_share,
          agent_share = v_agent.agent_share,
          paid_date = null
      where id = v_existing_commission_id;
    else
      insert into public.dv_accounting_commissions (
        transaction_id, agent_id, gross_commission, brokerage_share, agent_share, status
      ) values (
        t.id, v_agent.agent_id, v_agent.gross_commission,
        v_agent.brokerage_share, v_agent.agent_share, 'RETURNED'
      ) returning id into v_existing_commission_id;
    end if;

    update public.dv_accounting_commissions
    set status = 'VOID'
    where transaction_id = t.id
      and agent_id = v_agent.agent_id
      and id <> v_existing_commission_id
      and upper(coalesce(status, '')) not in ('PAID', 'VOID');

    if v_agent.agent_id = v_primary_agent_id then
      v_primary_commission_id := v_existing_commission_id;
    end if;

    v_updated_count := v_updated_count + 1;
    v_existing_commission_id := null;
  end loop;

  update public.dv_accounting_commissions c
  set status = 'VOID'
  where c.transaction_id = t.id
    and upper(coalesce(c.status, '')) not in ('PAID', 'VOID')
    and not exists (
      select 1
      from public.dv_accounting_commission_allocations a
      where a.transaction_id = t.id
        and a.agent_id = c.agent_id
        and a.status = 'APPROVED'
    );

  if v_primary_commission_id is null then
    select c.id into v_primary_commission_id
    from public.dv_accounting_commissions c
    where c.transaction_id = t.id
      and upper(coalesce(c.status, '')) = 'RETURNED'
    order by c.created_at, c.id
    limit 1;
  end if;

  update public.dv_accounting_transactions
  set commission_id = v_primary_commission_id,
      commission_payroll_status = 'RETURNED'
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'commission_id', v_primary_commission_id,
    'updated_agent_commission_rows', v_updated_count,
    'commission_payroll_status', 'RETURNED'
  );
end;
$function$;

commit;
