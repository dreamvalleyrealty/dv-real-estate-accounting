-- Mark the transaction fully paid only after every agent commission has been paid.
-- A first agent cheque must not close the entire transaction while another agent is still unpaid.
begin;

CREATE OR REPLACE FUNCTION public.dv_accounting_sync_paid_commission_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_transaction_id uuid;
  v_outstanding_count integer := 0;
  v_returned_count integer := 0;
  v_ready_count integer := 0;
  v_active_count integer := 0;
  v_next_payroll_status text;
BEGIN
  IF upper(coalesce(NEW.status, '')) <> 'PAID' THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dv_accounting_commission_cheques ch
    WHERE ch.commission_id = NEW.id
      AND upper(coalesce(ch.status, '')) = 'ISSUED'
      AND nullif(btrim(coalesce(ch.payment_reference, ch.cheque_number, '')), '') IS NOT NULL
  ) THEN
    RETURN NEW;
  END IF;

  v_transaction_id := NEW.transaction_id;
  IF v_transaction_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    count(*) FILTER (WHERE upper(coalesce(c.status, '')) NOT IN ('PAID', 'VOID')),
    count(*) FILTER (WHERE upper(coalesce(c.status, '')) = 'RETURNED'),
    count(*) FILTER (WHERE upper(coalesce(c.status, '')) IN ('READY', 'PROCESSING')),
    count(*) FILTER (WHERE upper(coalesce(c.status, '')) NOT IN ('VOID'))
  INTO v_outstanding_count, v_returned_count, v_ready_count, v_active_count
  FROM public.dv_accounting_commissions c
  WHERE c.transaction_id = v_transaction_id;

  IF v_active_count > 0 AND v_outstanding_count = 0 THEN
    UPDATE public.dv_accounting_transactions
    SET status = 'PAID',
        commission_payroll_status = 'PAID'
    WHERE id = v_transaction_id
      AND (upper(coalesce(status, '')) <> 'PAID'
        OR upper(coalesce(commission_payroll_status, '')) <> 'PAID');
    RETURN NEW;
  END IF;

  v_next_payroll_status := CASE
    WHEN v_returned_count > 0 THEN 'RETURNED'
    WHEN v_ready_count > 0 THEN 'READY'
    ELSE 'NOT_READY'
  END;

  UPDATE public.dv_accounting_transactions
  SET commission_payroll_status = v_next_payroll_status
  WHERE id = v_transaction_id
    AND upper(coalesce(status, '')) <> 'PAID'
    AND upper(coalesce(commission_payroll_status, '')) <> 'PAID';

  RETURN NEW;
END;
$function$
;

commit;
