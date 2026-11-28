-- Reclassify existing Desk Fee add-on records without changing any financial amounts,
-- payment statuses, cheque allocations, or service periods.
update public.dv_accounting_commission_charges
set charge_type = 'DESK_FEE'
where upper(trim(coalesce(charge_type,''))) = 'ADD_ON_SERVICE'
  and lower(trim(coalesce(description,''))) = 'desk fee';

-- Normalize active and inactive Desk Fee subscriptions so future billing and
-- historical catch-up use the dedicated desk-fee category.
update public.dv_accounting_agent_service_subscriptions
set service_type = 'DESK_FEE'
where upper(trim(coalesce(service_type,''))) = 'ADD_ON'
  and lower(trim(coalesce(name,''))) = 'desk fee';
