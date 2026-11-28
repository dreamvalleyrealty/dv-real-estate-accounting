-- Statement-based bank reconciliation. Additive only; existing accounting entries are preserved.
create table if not exists public.dv_accounting_bank_statements (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.dv_accounting_bank_accounts(id),
  period_start date not null,
  period_end date not null,
  opening_balance numeric(14,2) not null,
  closing_balance numeric(14,2) not null,
  file_path text not null,
  original_file_name text not null,
  mime_type text not null,
  file_size bigint not null check (file_size > 0),
  file_sha256 text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT','RECONCILED','VOID')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  reconciled_at timestamptz,
  reconciled_by uuid references auth.users(id),
  unique(bank_account_id, period_start, period_end, file_sha256),
  check (period_start <= period_end)
);

create table if not exists public.dv_accounting_bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.dv_accounting_bank_statements(id) on delete cascade,
  line_number integer not null check (line_number > 0),
  transaction_date date not null,
  description text not null,
  reference text,
  debit_amount numeric(14,2) not null default 0 check (debit_amount >= 0),
  credit_amount numeric(14,2) not null default 0 check (credit_amount >= 0),
  amount numeric(14,2) not null,
  matched_bank_transaction_id uuid references public.dv_accounting_bank_transactions(id),
  match_status text not null default 'UNMATCHED' check (match_status in ('UNMATCHED','MATCHED')),
  created_at timestamptz not null default now(),
  unique(statement_id, line_number),
  check (not (debit_amount > 0 and credit_amount > 0)),
  check (abs(amount - (credit_amount - debit_amount)) < 0.011)
);

alter table public.dv_accounting_bank_transactions
  add column if not exists reconciliation_id uuid references public.dv_accounting_reconciliations(id);

create index if not exists idx_dv_bank_statements_account_period
  on public.dv_accounting_bank_statements(bank_account_id, period_end desc);
create index if not exists idx_dv_bank_statement_lines_statement
  on public.dv_accounting_bank_statement_lines(statement_id, transaction_date);
create index if not exists idx_dv_bank_transactions_reconciliation
  on public.dv_accounting_bank_transactions(reconciliation_id);

alter table public.dv_accounting_bank_statements enable row level security;
alter table public.dv_accounting_bank_statement_lines enable row level security;

drop policy if exists dv_bank_statements_select on public.dv_accounting_bank_statements;
create policy dv_bank_statements_select on public.dv_accounting_bank_statements
  for select to authenticated using (public.dv_accounting_has_permission_all_scope('banking.view'));
drop policy if exists dv_bank_statements_insert on public.dv_accounting_bank_statements;
create policy dv_bank_statements_insert on public.dv_accounting_bank_statements
  for insert to authenticated with check (
    public.dv_accounting_has_permission_all_scope('banking.reconcile') and created_by = auth.uid()
  );
drop policy if exists dv_bank_statements_update on public.dv_accounting_bank_statements;
create policy dv_bank_statements_update on public.dv_accounting_bank_statements
  for update to authenticated using (public.dv_accounting_has_permission_all_scope('banking.reconcile'))
  with check (public.dv_accounting_has_permission_all_scope('banking.reconcile'));
drop policy if exists dv_bank_statements_delete on public.dv_accounting_bank_statements;
create policy dv_bank_statements_delete on public.dv_accounting_bank_statements
  for delete to authenticated using (
    public.dv_accounting_has_permission_all_scope('banking.reconcile') and status = 'DRAFT'
  );

drop policy if exists dv_bank_statement_lines_select on public.dv_accounting_bank_statement_lines;
create policy dv_bank_statement_lines_select on public.dv_accounting_bank_statement_lines
  for select to authenticated using (
    exists (select 1 from public.dv_accounting_bank_statements s
      where s.id = statement_id and public.dv_accounting_has_permission_all_scope('banking.view'))
  );
drop policy if exists dv_bank_statement_lines_insert on public.dv_accounting_bank_statement_lines;
create policy dv_bank_statement_lines_insert on public.dv_accounting_bank_statement_lines
  for insert to authenticated with check (
    exists (select 1 from public.dv_accounting_bank_statements s
      where s.id = statement_id and s.status = 'DRAFT'
        and public.dv_accounting_has_permission_all_scope('banking.reconcile'))
  );
drop policy if exists dv_bank_statement_lines_update on public.dv_accounting_bank_statement_lines;
create policy dv_bank_statement_lines_update on public.dv_accounting_bank_statement_lines
  for update to authenticated using (
    exists (select 1 from public.dv_accounting_bank_statements s
      where s.id = statement_id and s.status = 'DRAFT'
        and public.dv_accounting_has_permission_all_scope('banking.reconcile'))
  ) with check (
    exists (select 1 from public.dv_accounting_bank_statements s
      where s.id = statement_id and s.status = 'DRAFT'
        and public.dv_accounting_has_permission_all_scope('banking.reconcile'))
  );
drop policy if exists dv_bank_statement_lines_delete on public.dv_accounting_bank_statement_lines;
create policy dv_bank_statement_lines_delete on public.dv_accounting_bank_statement_lines
  for delete to authenticated using (
    exists (select 1 from public.dv_accounting_bank_statements s
      where s.id = statement_id and s.status = 'DRAFT'
        and public.dv_accounting_has_permission_all_scope('banking.reconcile'))
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dv-bank-statements','dv-bank-statements',false,20971520,
  array['application/pdf','text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public=false, file_size_limit=20971520,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists dv_bank_statement_files_read on storage.objects;
create policy dv_bank_statement_files_read on storage.objects for select to authenticated
  using (bucket_id='dv-bank-statements' and public.dv_accounting_has_permission_all_scope('banking.view'));
drop policy if exists dv_bank_statement_files_insert on storage.objects;
create policy dv_bank_statement_files_insert on storage.objects for insert to authenticated
  with check (bucket_id='dv-bank-statements' and public.dv_accounting_has_permission_all_scope('banking.reconcile'));
drop policy if exists dv_bank_statement_files_delete on storage.objects;
create policy dv_bank_statement_files_delete on storage.objects for delete to authenticated
  using (bucket_id='dv-bank-statements' and public.dv_accounting_has_permission_all_scope('banking.reconcile'));

create or replace function public.dv_accounting_finalize_bank_statement(p_statement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_statement public.dv_accounting_bank_statements%rowtype;
  v_bank public.dv_accounting_bank_accounts%rowtype;
  v_line_count integer;
  v_matched_count integer;
  v_book_balance numeric(14,2);
  v_outstanding numeric(14,2);
  v_adjusted_bank numeric(14,2);
  v_trust_liability numeric(14,2) := 0;
  v_bank_book_diff numeric(14,2);
  v_bank_liability_diff numeric(14,2) := 0;
  v_reconciliation_id uuid;
  v_now timestamptz := now();
begin
  if auth.uid() is null then raise exception 'Sign in before reconciling a bank statement.'; end if;
  if not public.dv_accounting_has_permission_all_scope('banking.reconcile') then
    raise exception 'You do not have permission to finalize bank reconciliations.' using errcode='42501';
  end if;

  select * into v_statement
  from public.dv_accounting_bank_statements
  where id = p_statement_id
  for update;
  if not found then raise exception 'Bank statement was not found.'; end if;
  if v_statement.status <> 'DRAFT' then raise exception 'Only a draft statement can be reconciled.'; end if;

  select * into v_bank from public.dv_accounting_bank_accounts
  where id = v_statement.bank_account_id and active = true
  for update;
  if not found then raise exception 'The selected bank account is inactive or unavailable.'; end if;

  select count(*), count(*) filter (where match_status='MATCHED' and matched_bank_transaction_id is not null)
  into v_line_count, v_matched_count
  from public.dv_accounting_bank_statement_lines
  where statement_id = v_statement.id;
  if v_line_count = 0 then raise exception 'The uploaded statement contains no transaction lines.'; end if;
  if v_line_count <> v_matched_count then
    raise exception 'Every statement transaction must be matched to a book transaction before finalizing.';
  end if;

  if exists (
    select 1
    from public.dv_accounting_bank_statement_lines l
    left join public.dv_accounting_bank_transactions bt
      on bt.id = l.matched_bank_transaction_id
    where l.statement_id = v_statement.id
      and (bt.id is null or bt.bank_account_id <> v_statement.bank_account_id
        or bt.reconciled = true
        or bt.transaction_date <> l.transaction_date
        or abs(bt.amount - l.amount) > 0.01)
  ) then
    raise exception 'A matched book transaction is missing, already reconciled, or does not agree with its statement line.';
  end if;

  if exists (
    select matched_bank_transaction_id
    from public.dv_accounting_bank_statement_lines
    where statement_id = v_statement.id
    group by matched_bank_transaction_id
    having count(*) > 1
  ) then raise exception 'A book transaction cannot be matched to more than one statement line.'; end if;

  select round(coalesce(v_bank.opening_balance,0) +
    coalesce(sum(amount),0),2)
  into v_book_balance
  from public.dv_accounting_bank_transactions
  where bank_account_id = v_bank.id and transaction_date <= v_statement.period_end;

  select round(coalesce(sum(bt.amount),0),2)
  into v_outstanding
  from public.dv_accounting_bank_transactions bt
  where bt.bank_account_id = v_bank.id
    and bt.transaction_date <= v_statement.period_end
    and bt.reconciled = false
    and not exists (
      select 1 from public.dv_accounting_bank_statement_lines l
      where l.statement_id = v_statement.id
        and l.matched_bank_transaction_id = bt.id
    );

  v_adjusted_bank := round(v_statement.closing_balance + v_outstanding,2);
  v_bank_book_diff := round(v_adjusted_bank - v_book_balance,2);

  if v_bank.account_type in ('REAL_ESTATE_TRUST','COMMISSION_TRUST') then
    select round(coalesce(sum(
      case when upper(coalesce(l.direction,'')) in ('RECEIVABLE','DEPOSIT','CREDIT') then l.amount
           else -l.amount end
    ),0),2)
    into v_trust_liability
    from public.dv_accounting_trust_liabilities l
    left join public.dv_accounting_trust_transactions tt on tt.id = l.trust_transaction_id
    where l.trust_account_type = v_bank.account_type
      and (tt.bank_account_id = v_bank.id or (l.trust_transaction_id is null and l.company_id = v_bank.company_id))
      and (tt.ledger_date is null or tt.ledger_date <= v_statement.period_end);
    v_bank_liability_diff := round(v_book_balance - v_trust_liability,2);
  end if;

  if abs(v_bank_book_diff) > 0.01 then
    raise exception 'Reconciliation difference is % after outstanding book transactions. Review unmatched entries before finalizing.', v_bank_book_diff;
  end if;
  if v_bank.account_type in ('REAL_ESTATE_TRUST','COMMISSION_TRUST') and abs(v_bank_liability_diff) > 0.01 then
    raise exception 'Trust liability does not agree with the book balance. Difference: %.', v_bank_liability_diff;
  end if;

  insert into public.dv_accounting_reconciliations (
    bank_account_id, period_end, statement_balance, book_balance,
    trust_liability_balance, bank_to_book_difference, bank_to_liability_difference,
    status, reviewed_by, reviewed_at, review_signed_at
  ) values (
    v_bank.id, v_statement.period_end, v_statement.closing_balance, v_book_balance,
    v_trust_liability, v_bank_book_diff, v_bank_liability_diff,
    'RECONCILED', auth.uid(), v_now, v_now
  )
  on conflict (bank_account_id, period_end) do update set
    statement_balance=excluded.statement_balance,
    book_balance=excluded.book_balance,
    trust_liability_balance=excluded.trust_liability_balance,
    bank_to_book_difference=excluded.bank_to_book_difference,
    bank_to_liability_difference=excluded.bank_to_liability_difference,
    status='RECONCILED',
    reviewed_by=auth.uid(),
    reviewed_at=v_now,
    review_signed_at=v_now
  where public.dv_accounting_reconciliations.status <> 'RECONCILED'
  returning id into v_reconciliation_id;

  if v_reconciliation_id is null then
    raise exception 'This account and statement period already has a completed reconciliation.';
  end if;

  update public.dv_accounting_bank_transactions bt
  set reconciled=true, reconciliation_id=v_reconciliation_id
  where bt.id in (
    select matched_bank_transaction_id from public.dv_accounting_bank_statement_lines
    where statement_id=v_statement.id
  );

  update public.dv_accounting_bank_statements
  set status='RECONCILED', reconciled_at=v_now, reconciled_by=auth.uid()
  where id=v_statement.id;

  return jsonb_build_object(
    'ok',true,'reconciliation_id',v_reconciliation_id,
    'book_balance',v_book_balance,'adjusted_bank_balance',v_adjusted_bank,
    'outstanding_book_items',v_outstanding,'trust_liability_balance',v_trust_liability
  );
end;
$$;

revoke all on function public.dv_accounting_finalize_bank_statement(uuid) from public;
grant execute on function public.dv_accounting_finalize_bank_statement(uuid) to authenticated;
