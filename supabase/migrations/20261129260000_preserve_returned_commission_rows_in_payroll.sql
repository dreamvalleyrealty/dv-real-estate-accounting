-- Do not reactivate returned commission rows when a multi-agent trade is resent to payroll.
begin;
CREATE OR REPLACE FUNCTION public.dv_accounting_resend_commission_to_payroll(p_transaction_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.dv_accounting_transactions%rowtype;
  v_count integer;
  v_paid integer;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to send a trade to Commission Payroll';
  end if;
  if not public.dv_accounting_is_trade_admin() then
    raise exception 'Only a trade administrator can send a closed trade to Commission Payroll';
  end if;

  select * into t
  from public.dv_accounting_transactions
  where id = p_transaction_id
  for update;

  if not found then raise exception 'Transaction not found'; end if;
  if upper(coalesce(t.status,'')) <> 'CLOSED' then
    raise exception 'Only closed transactions can be sent to Commission Payroll';
  end if;

  select count(*) filter (where upper(coalesce(c.status,''))='PAID'),
         count(*) filter (where upper(coalesce(c.status,'')) not in ('PAID','RETURNED','VOID'))
  into v_paid, v_count
  from public.dv_accounting_commissions c
  where c.transaction_id = t.id;

  if v_count = 0 then
    raise exception 'No unpaid commission record exists for this trade. Close and send the transaction to payroll first.';
  end if;

  update public.dv_accounting_commissions
  set status = 'READY'
  where transaction_id = t.id
    and upper(coalesce(status,'')) not in ('PAID','RETURNED','VOID');

  update public.dv_accounting_transactions
  set commission_payroll_status = 'READY'
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'transaction_id', t.id,
    'commission_payroll_status', 'READY',
    'updated_commission_rows', v_count,
    'paid_commission_rows_untouched', v_paid,
    'ar_receipt_changed', false
  );
end;
$function$
;
commit;
