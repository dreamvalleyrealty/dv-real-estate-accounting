-- Roll back an unrelated representation-classification sync that was applied
-- during investigation. This does not modify transaction or commission data.
DROP TRIGGER IF EXISTS trg_sync_multi_representation_transaction_link
  ON public.dv_accounting_agent_trade_submissions;
DROP TRIGGER IF EXISTS trg_sync_multi_representation_transaction_link_insert
  ON public.dv_accounting_agent_trade_submissions;
DROP FUNCTION IF EXISTS public.dv_accounting_sync_multi_representation_transaction_link();
