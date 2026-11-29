-- Multi-representation commission allocation foundation.
-- BOTH is used only when one agent's two side allocations are combined into a single allocation record.
-- Additive only. Existing transaction, commission and payroll records remain unchanged.
begin;

alter table public.dv_accounting_transactions
  add column if not exists same_agent_commission_mode text;

alter table public.dv_accounting_transactions
  drop constraint if exists dv_accounting_transactions_same_agent_commission_mode_check;

alter table public.dv_accounting_transactions
  add constraint dv_accounting_transactions_same_agent_commission_mode_check
  check (
    same_agent_commission_mode is null
    or same_agent_commission_mode in ('SINGLE_ALLOCATION', 'SEPARATE_ALLOCATIONS')
  );

create table if not exists public.dv_accounting_transaction_representatives (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.dv_accounting_transactions(id) on delete cascade,
  agent_id uuid not null references public.dv_accounting_agents(id),
  party_side text not null check (party_side in ('BUYER', 'SELLER', 'TENANT', 'LANDLORD')),
  is_primary boolean not null default false,
  allocation_percent numeric(7,4) null
    check (allocation_percent is null or (allocation_percent >= 0 and allocation_percent <= 100)),
  submission_id uuid null references public.dv_accounting_agent_trade_submissions(id) on delete set null,
  notes text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dv_accounting_transaction_representatives_unique
    unique (transaction_id, agent_id, party_side)
);

create index if not exists idx_dv_transaction_representatives_transaction
  on public.dv_accounting_transaction_representatives(transaction_id);
create index if not exists idx_dv_transaction_representatives_agent
  on public.dv_accounting_transaction_representatives(agent_id);

create table if not exists public.dv_accounting_commission_allocations (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.dv_accounting_transactions(id) on delete restrict,
  agent_id uuid not null references public.dv_accounting_agents(id),
  represented_side text not null check (represented_side in ('BUYER', 'SELLER', 'TENANT', 'LANDLORD', 'BOTH')),
  allocation_number integer not null default 1 check (allocation_number > 0),
  commission_term_id uuid null references public.dv_accounting_transaction_commissions(id) on delete set null,
  allocation_percent numeric(7,4) null
    check (allocation_percent is null or (allocation_percent >= 0 and allocation_percent <= 100)),
  gross_commission numeric(14,2) not null default 0 check (gross_commission >= 0),
  brokerage_share numeric(14,2) not null default 0,
  agent_share numeric(14,2) not null default 0,
  transaction_deductions numeric(14,2) not null default 0,
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'APPROVED', 'POSTED', 'VOID')),
  calculation_snapshot jsonb not null default '{}'::jsonb,
  approved_at timestamptz null,
  approved_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dv_accounting_commission_allocations_side_agent_unique
    unique (transaction_id, agent_id, represented_side, allocation_number)
);

create index if not exists idx_dv_commission_allocations_transaction
  on public.dv_accounting_commission_allocations(transaction_id);
create index if not exists idx_dv_commission_allocations_agent
  on public.dv_accounting_commission_allocations(agent_id);
create index if not exists idx_dv_commission_allocations_status
  on public.dv_accounting_commission_allocations(status);

alter table public.dv_accounting_transaction_representatives enable row level security;
alter table public.dv_accounting_commission_allocations enable row level security;

drop policy if exists "transaction representatives admin access"
  on public.dv_accounting_transaction_representatives;
create policy "transaction representatives admin access"
  on public.dv_accounting_transaction_representatives
  for all to authenticated
  using (public.dv_accounting_is_trade_admin())
  with check (public.dv_accounting_is_trade_admin());

drop policy if exists "commission allocations admin access"
  on public.dv_accounting_commission_allocations;
create policy "commission allocations admin access"
  on public.dv_accounting_commission_allocations
  for all to authenticated
  using (public.dv_accounting_is_trade_admin())
  with check (public.dv_accounting_is_trade_admin());

drop trigger if exists dv_accounting_audit_trigger
  on public.dv_accounting_transaction_representatives;
create trigger dv_accounting_audit_trigger
  after insert or update or delete on public.dv_accounting_transaction_representatives
  for each row execute function public.dv_accounting_capture_audit_log();

drop trigger if exists dv_accounting_audit_trigger
  on public.dv_accounting_commission_allocations;
create trigger dv_accounting_audit_trigger
  after insert or update or delete on public.dv_accounting_commission_allocations
  for each row execute function public.dv_accounting_capture_audit_log();

drop trigger if exists trg_dv_transaction_representatives_updated
  on public.dv_accounting_transaction_representatives;
create trigger trg_dv_transaction_representatives_updated
  before update on public.dv_accounting_transaction_representatives
  for each row execute function public.dv_accounting_set_updated_at();

drop trigger if exists trg_dv_commission_allocations_updated
  on public.dv_accounting_commission_allocations;
create trigger trg_dv_commission_allocations_updated
  before update on public.dv_accounting_commission_allocations
  for each row execute function public.dv_accounting_set_updated_at();

commit;
