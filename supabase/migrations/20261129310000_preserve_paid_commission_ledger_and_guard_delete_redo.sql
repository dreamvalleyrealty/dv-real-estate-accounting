-- Preserve paid commission history and prevent a single-agent redo from reopening a
-- transaction while another represented agent still has an active commission row.
--
-- Issued commission cheques are accounting events. Their trust/bank ledger entries
-- must be reversed through an explicit accounting workflow, never deleted here.

begin;

create or replace function public.dv_accounting_delete_paid_commission(p_commission_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  c public.dv_accounting_commissions%rowtype;
  t public.dv_accounting_transactions%rowtype;
  v_role text;
  v_cheques integer := 0;
  v_corrections integer := 0;
  v_reference_prefix text;
begin
  select upper(coalesce(p.role, ''))
    into v_role
  from public.dv_accounting_user_profiles p
  where p.user_id = auth.uid()
  limit 1;

  if coalesce(v_role, '') <> 'SUPERADMIN' then
    raise exception 'Super Admin permission required to correct a paid commission';
  end if;

  select *
    into c
  from public.dv_accounting_commissions
  where id = p_commission_id
  for update;

  if not found then
    raise exception 'Commission record not found';
  end if;

  if upper(coalesce(c.status, '')) <> 'PAID' then
    raise exception 'Only a paid commission can be corrected with this action';
  end if;

  select *
    into t
  from public.dv_accounting_transactions
  where id = c.transaction_id
  for update;

  if not found then
    raise exception 'Linked transaction not found';
  end if;

  -- Do not reopen one agent's commission while any other agent row is still active.
  -- This includes unpaid and returned rows, which must not remain payable against
  -- an allocation snapshot that is being reopened for recalculation.
  if exists (
    select 1
    from public.dv_accounting_commissions other_commission
    where other_commission.transaction_id = c.transaction_id
      and other_commission.id <> c.id
      and upper(coalesce(other_commission.status, '')) <> 'VOID'
  ) then
    raise exception
      'Another active agent commission exists on this transaction. A single-agent redo is not safe. Correct the transaction allocations and payroll together, while preserving any paid commission and its payment history.';
  end if;

  -- A settled correction is an accounting event and cannot be voided by Delete & Redo.
  if exists (
    select 1
    from public.dv_accounting_commission_corrections correction
    where correction.commission_id = c.id
      and upper(coalesce(correction.status, '')) = 'SETTLED'
  ) then
    raise exception
      'A settled correction exists for this commission. Keep the paid record and process any further adjustment through a new correction.';
  end if;

  -- A paid commission without a cheque audit row cannot be safely classified as unpaid.
  if not exists (
    select 1
    from public.dv_accounting_commission_cheques cheque
    where cheque.commission_id = c.id
  ) then
    raise exception
      'No commission cheque audit record exists for this paid commission. Keep the paid record and investigate the payment history before making a correction.';
  end if;

  v_reference_prefix := 'COMMISSION-CHEQUE:';

  -- Issued cheques may already have been delivered to the agent, even if a ledger
  -- posting is missing. Do not erase or replace them through this workflow.
  if exists (
    select 1
    from public.dv_accounting_commission_cheques cheque
    where cheque.commission_id = c.id
      and (
        upper(coalesce(cheque.status, '')) = 'ISSUED'
        or cheque.issued_at is not null
      )
  ) then
    raise exception
      'An issued commission cheque exists. Do not delete or redo this payment. Preserve the cheque and ledger history, then use an approved payment-reversal or commission-correction workflow.';
  end if;

  -- Protect trust ledger entries, including split disbursements whose references
  -- use the base cheque reference followed by a sequence suffix.
  if exists (
    select 1
    from public.dv_accounting_commission_cheques cheque
    join public.dv_accounting_trust_transactions trust_entry
      on trust_entry.reference like
        v_reference_prefix || cheque.id::text || '%'
    where cheque.commission_id = c.id
  ) then
    raise exception
      'A Commission Trust ledger entry is linked to this cheque. The ledger entry must be reversed, not deleted, before the commission can be corrected.';
  end if;

  -- Protect the accounting bank book.
  if exists (
    select 1
    from public.dv_accounting_commission_cheques cheque
    join public.dv_accounting_bank_transactions bank_entry
      on bank_entry.reference like
        v_reference_prefix || cheque.id::text || '%'
    where cheque.commission_id = c.id
  ) then
    raise exception
      'A bank-book entry is linked to this cheque. Reconcile or reverse the bank entry before correcting the commission.';
  end if;

  -- Protect legacy bank-feed records tied to the cheque/payment reference.
  if exists (
    select 1
    from public.dv_accounting_commission_cheques cheque
    join public.dv_bank_transactions legacy_bank_entry
      on legacy_bank_entry.reference_number in (
        nullif(btrim(cheque.payment_reference), ''),
        nullif(btrim(cheque.cheque_number), '')
      )
    where cheque.commission_id = c.id

  ) then
    raise exception
      'A bank-feed transaction is linked to this cheque. Preserve the bank record and complete the accounting reversal before correcting the commission.';
  end if;

  -- Keep correction rows for audit. Only open corrections may be voided here.
  update public.dv_accounting_commission_corrections
  set status = 'VOID',
      notes = concat_ws(
        E'\n',
        nullif(btrim(coalesce(notes, '')), ''),
        'Voided as part of a Super Admin commission correction.'
      )
  where commission_id = c.id
    and upper(coalesce(status, '')) = 'OPEN';
  get diagnostics v_corrections = row_count;

  -- Keep the cheque record as an audit record; only unissued drafts/approvals
  -- can be voided by this action.
  update public.dv_accounting_commission_cheques
  set status = 'VOID'
  where commission_id = c.id
    and upper(coalesce(status, '')) in ('DRAFT', 'APPROVED');
  get diagnostics v_cheques = row_count;

  -- Retain the commission row instead of deleting its history or breaking references.
  update public.dv_accounting_commissions
  set status = 'VOID',
      paid_date = null
  where id = c.id;

  -- The paid agent was the only paid agent on this transaction, so it is safe
  -- to reopen the approved allocations for a controlled recalculation.
  update public.dv_accounting_commission_allocations
  set status = 'APPROVED'
  where transaction_id = t.id
    and status = 'POSTED';

  update public.dv_accounting_transactions
  set status = 'FINALIZED',
      closed_at = null,
      closed_by = null,
      commission_id = null,
      commission_payroll_status = 'NOT_READY'
  where id = t.id;

  return jsonb_build_object(
    'ok', true,
    'commission_id', c.id,
    'transaction_id', t.id,
    'voided_cheques', v_cheques,
    'voided_corrections', v_corrections,
    'preserved_commission_record', true,
    'preserved_trust_and_bank_history', true,
    'transaction_status', 'FINALIZED'
  );
end;
$function$;

revoke all on function public.dv_accounting_delete_paid_commission(uuid) from public;
grant execute on function public.dv_accounting_delete_paid_commission(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
