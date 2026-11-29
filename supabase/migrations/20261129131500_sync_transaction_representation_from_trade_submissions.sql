-- Keep the transaction-level representation classification in sync with
-- the explicit representation data on agent trade submissions.
-- Historical submissions without explicit representation data remain unchanged.

CREATE OR REPLACE FUNCTION public.dv_accounting_sync_multi_representation_transaction_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_type text;
  v_payload jsonb := COALESCE(NEW.payload, '{}'::jsonb);
BEGIN
  IF NEW.transaction_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- A grouped pair is the authoritative signal for the two-sided
  -- multi-representation workflow. Both submissions must share one transaction.
  IF NEW.representation_group_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.dv_accounting_agent_trade_submissions paired
      WHERE paired.representation_group_id = NEW.representation_group_id
        AND paired.id <> NEW.id
        AND paired.transaction_id IS NOT NULL
        AND paired.transaction_id IS DISTINCT FROM NEW.transaction_id
    ) THEN
      RAISE EXCEPTION 'Multi-representation submissions must share one transaction';
    END IF;

    UPDATE public.dv_accounting_transactions
       SET representation_type = 'MULTIPLE_REPRESENTATION'
     WHERE id = NEW.transaction_id
       AND representation_type IS DISTINCT FROM 'MULTIPLE_REPRESENTATION';

    UPDATE public.dv_accounting_agent_trade_submissions
       SET transaction_id = NEW.transaction_id,
           updated_at = now()
     WHERE representation_group_id = NEW.representation_group_id
       AND id <> NEW.id
       AND transaction_id IS NULL;

    RETURN NEW;
  END IF;

  -- Respect an explicit classification supplied by the trade submission.
  v_type := upper(nullif(btrim(v_payload->>'representation_type'), ''));

  IF v_type NOT IN (
    'SINGLE_REPRESENTATION',
    'MULTIPLE_REPRESENTATION',
    'SELF_REPRESENTED_PARTY'
  ) THEN
    v_type := NULL;
  END IF;

  -- Recognize SRP statuses at the top level and on individual parties.
  IF v_type IS NULL AND (
    regexp_replace(upper(coalesce(v_payload->>'buyer_representation_status', '')), '[^A-Z0-9]', '', 'g')
      IN ('SRP', 'SELFREPRESENTED', 'UNREPRESENTED', 'NOTREPRESENTED')
    OR regexp_replace(upper(coalesce(v_payload->>'seller_representation_status', '')), '[^A-Z0-9]', '', 'g')
      IN ('SRP', 'SELFREPRESENTED', 'UNREPRESENTED', 'NOTREPRESENTED')
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_payload->'buyers') = 'array'
          THEN v_payload->'buyers' ELSE '[]'::jsonb END
      ) AS party(value)
      WHERE regexp_replace(upper(coalesce(party.value->>'representation_status', '')), '[^A-Z0-9]', '', 'g')
        IN ('SRP', 'SELFREPRESENTED', 'UNREPRESENTED', 'NOTREPRESENTED')
    )
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_payload->'sellers') = 'array'
          THEN v_payload->'sellers' ELSE '[]'::jsonb END
      ) AS party(value)
      WHERE regexp_replace(upper(coalesce(party.value->>'representation_status', '')), '[^A-Z0-9]', '', 'g')
        IN ('SRP', 'SELFREPRESENTED', 'UNREPRESENTED', 'NOTREPRESENTED')
    )
  ) THEN
    v_type := 'SELF_REPRESENTED_PARTY';
  END IF;

  -- Only classify a regular single-representation trade when the submission
  -- explicitly includes the multi-representation flag. Do not infer for legacy rows.
  IF v_type IS NULL AND v_payload ? 'multi_representation_enabled' THEN
    v_type := CASE
      WHEN upper(coalesce(v_payload->>'multi_representation_enabled', '')) IN ('TRUE', '1', 'YES')
        THEN 'MULTIPLE_REPRESENTATION'
      ELSE 'SINGLE_REPRESENTATION'
    END;
  END IF;

  -- Preserve an administrator's explicit transaction-editor choice.
  IF v_type IS NOT NULL THEN
    UPDATE public.dv_accounting_transactions
       SET representation_type = COALESCE(representation_type, v_type)
     WHERE id = NEW.transaction_id;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_multi_representation_transaction_link
  ON public.dv_accounting_agent_trade_submissions;

CREATE TRIGGER trg_sync_multi_representation_transaction_link
AFTER UPDATE OF transaction_id, representation_group_id, payload
ON public.dv_accounting_agent_trade_submissions
FOR EACH ROW
EXECUTE FUNCTION public.dv_accounting_sync_multi_representation_transaction_link();

CREATE TRIGGER trg_sync_multi_representation_transaction_link_insert
AFTER INSERT
ON public.dv_accounting_agent_trade_submissions
FOR EACH ROW
EXECUTE FUNCTION public.dv_accounting_sync_multi_representation_transaction_link();
