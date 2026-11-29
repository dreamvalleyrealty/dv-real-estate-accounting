-- Reopen posted side allocations when a Super Admin uses Delete & Redo for a paid commission.
begin;
CREATE OR REPLACE FUNCTION public.dv_accounting_delete_paid_commission(p_commission_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.dv_accounting_commissions%rowtype; t public.dv_accounting_transactions%rowtype; v_role text; v_cheques integer:=0; v_charges integer:=0; v_corrections integer:=0; v_trust_entries integer:=0; v_bank_entries integer:=0;
BEGIN
 SELECT upper(coalesce(role,'')) INTO v_role FROM public.dv_accounting_user_profiles WHERE user_id=auth.uid() LIMIT 1;
 IF coalesce(v_role,'')<>'SUPERADMIN' THEN RAISE EXCEPTION 'Super Admin permission required to delete a paid commission'; END IF;
 SELECT * INTO c FROM public.dv_accounting_commissions WHERE id=p_commission_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Commission record not found'; END IF;
 IF upper(coalesce(c.status,''))<>'PAID' THEN RAISE EXCEPTION 'Only a paid commission can be deleted with Delete & Redo'; END IF;
 SELECT * INTO t FROM public.dv_accounting_transactions WHERE id=c.transaction_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Linked transaction not found'; END IF;
 DELETE FROM public.dv_accounting_commission_corrections WHERE commission_id=c.id;
 GET DIAGNOSTICS v_corrections=ROW_COUNT;
 -- Remove ledger entries created specifically for the issued cheque before removing its source record.
 DELETE FROM public.dv_accounting_trust_transactions WHERE reference IN (SELECT 'COMMISSION-CHEQUE:'||id::text FROM public.dv_accounting_commission_cheques WHERE commission_id=c.id);
 GET DIAGNOSTICS v_trust_entries=ROW_COUNT;
 -- Remove any bank-feed/ledger transaction directly tied to these commission cheque records, but only where the reference clearly identifies this cheque.
 DELETE FROM public.dv_bank_transactions WHERE reference_number IN (SELECT coalesce(nullif(payment_reference,''),nullif(cheque_number,'')) FROM public.dv_accounting_commission_cheques WHERE commission_id=c.id)
   AND (description ILIKE '%commission%' OR description ILIKE '%'||coalesce(t.transaction_number,'')||'%');
 GET DIAGNOSTICS v_bank_entries=ROW_COUNT;
 UPDATE public.dv_accounting_commission_charges SET status='OPEN',applied_to_cheque_id=NULL WHERE applied_to_cheque_id IN (SELECT id FROM public.dv_accounting_commission_cheques WHERE commission_id=c.id);
 DELETE FROM public.dv_accounting_commission_charges WHERE commission_id=c.id;
 GET DIAGNOSTICS v_charges=ROW_COUNT;
 DELETE FROM public.dv_accounting_commission_cheques WHERE commission_id=c.id;
 GET DIAGNOSTICS v_cheques=ROW_COUNT;
 DELETE FROM public.dv_accounting_commissions WHERE id=c.id;
 -- The paid cheque and commission row are removed above; reopen the allocation snapshot
 -- so the transaction can be finalized and all agent commission rows can be recreated.
 UPDATE public.dv_accounting_commission_allocations
 SET status='APPROVED'
 WHERE transaction_id=t.id
   AND status='POSTED';
 UPDATE public.dv_accounting_transactions SET status='FINALIZED',closed_at=NULL,closed_by=NULL,commission_id=NULL,commission_payroll_status='NOT_READY' WHERE id=t.id;
 RETURN jsonb_build_object('ok',true,'commission_id',c.id,'transaction_id',t.id,'deleted_cheques',v_cheques,'deleted_charges',v_charges,'deleted_corrections',v_corrections,'deleted_trust_entries',v_trust_entries,'deleted_bank_entries',v_bank_entries,'transaction_status','FINALIZED');
END $function$
;
commit;
