alter table public.dv_agent_expenses
  add column if not exists service_period_start date,
  add column if not exists service_period_end date;

create index if not exists dv_agent_expenses_service_period_start_idx
  on public.dv_agent_expenses (service_period_start);
