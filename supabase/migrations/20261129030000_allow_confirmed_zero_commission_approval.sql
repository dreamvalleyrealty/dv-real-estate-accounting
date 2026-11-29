-- Require an explicit confirmation before approving a transaction with no brokerage commission.
-- A positive courtesy commission continues through the existing commission calculation path.
drop function if exists public.dv_accounting_approve_transaction_commission(uuid);

create function public.dv_accounting_approve_transaction_commission(
  p_transaction_id uuid,
  p_no_commission_confirmed boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  t public.dv_accounting_transactions%rowtype;
begin
  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found';
  end if;

  if t.status not in ('DRAFT','OPEN') then
    raise exception 'Only draft or open transactions can have commission approved';
  end if;

  if coalesce(t.gross_commission,0) <= 0
     and coalesce(t.agent_commission,0) <= 0
     and not coalesce(p_no_commission_confirmed,false) then
    raise exception 'Confirm that this transaction has no commission before approval';
  end if;

  update public.dv_accounting_transactions
  set status = 'OPEN',
      commission_approved = true,
      commission_approved_at = coalesce(commission_approved_at, now()),
      commission_approved_amount = coalesce(t.gross_commission,0),
      commission_approved_agent_payable = coalesce(t.agent_commission,0)
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'status', 'OPEN',
    'approved_amount', coalesce(t.gross_commission,0),
    'agent_payable', coalesce(t.agent_commission,0),
    'no_commission_confirmed', coalesce(p_no_commission_confirmed,false)
  );
end
$function$;

grant execute on function public.dv_accounting_approve_transaction_commission(uuid, boolean) to anon, authenticated, service_role;
