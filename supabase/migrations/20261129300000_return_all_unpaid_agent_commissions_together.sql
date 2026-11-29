-- Return all unpaid agent commission rows together; paid agent cheques cannot be disturbed.
begin;
CREATE OR REPLACE FUNCTION public.dv_accounting_send_commission_back_to_transaction(p_commission_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c public.dv_accounting_commissions%rowtype;
  t public.dv_accounting_transactions%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to return a commission to the transaction';
  END IF;
  IF NOT public.dv_accounting_is_trade_admin() THEN
    RAISE EXCEPTION 'Only a trade administrator can send a commission back to the transaction';
  END IF;

  SELECT * INTO c FROM public.dv_accounting_commissions WHERE id=p_commission_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commission record not found'; END IF;
  IF upper(coalesce(c.status,''))='PAID' THEN
    RAISE EXCEPTION 'This commission is already paid and cannot be sent back. Use the paid-commission correction workflow.';
  END IF;

  SELECT * INTO t FROM public.dv_accounting_transactions WHERE id=c.transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The related transaction could not be found'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.dv_accounting_commissions other
    WHERE other.transaction_id=t.id
      AND other.id<>c.id
      AND upper(coalesce(other.status,''))='PAID'
  ) THEN
    RAISE EXCEPTION 'Another agent commission for this transaction has already been paid. Use the paid-commission correction workflow to protect the completed payment.';
  END IF;

  -- Return the complete unpaid trade commission set so side allocations can be reviewed together.
  UPDATE public.dv_accounting_commissions
  SET status='RETURNED'
  WHERE transaction_id=t.id
    AND upper(coalesce(status,'')) NOT IN ('PAID','VOID');

  UPDATE public.dv_accounting_transactions SET commission_payroll_status='RETURNED' WHERE id=t.id;

  RETURN jsonb_build_object('ok',true,'commission_id',c.id,'transaction_id',t.id,
    'transaction_number',t.transaction_number,'commission_status','RETURNED',
    'commission_payroll_status','RETURNED');
END
$function$
;
commit;
