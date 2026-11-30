-- Branch-scoped stock adjustments for Inventory Control.
ALTER TABLE public.dv_accounting_inventory_movements
  ADD COLUMN IF NOT EXISTS previous_quantity numeric(12,2),
  ADD COLUMN IF NOT EXISTS new_quantity numeric(12,2),
  ADD COLUMN IF NOT EXISTS adjustment_reason text;

INSERT INTO public.dv_accounting_permission_catalog
  (code, module, label, description, sort_order)
VALUES ('inventory.stock.manage', 'Inventory Control', 'Adjust branch stock',
        'Change stock quantities only for branches assigned to the user.', 82)
ON CONFLICT (code) DO UPDATE
SET module=EXCLUDED.module, label=EXCLUDED.label, description=EXCLUDED.description;

INSERT INTO public.dv_accounting_role_permission_rules(role,permission_code,allowed,access_scope)
SELECT r.role, 'inventory.stock.manage', r.role='SUPERADMIN',
       CASE WHEN r.role='SUPERADMIN' THEN 'ALL' ELSE 'BRANCH' END
FROM (VALUES ('SUPERADMIN'),('ADMIN'),('MANAGER'),('STAFF'),('ACCOUNTANT'),('VIEWER'),('AGENT')) r(role)
ON CONFLICT (role,permission_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.dv_accounting_inventory_stock_branch_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.dv_accounting_branches(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,branch_id)
);
CREATE INDEX IF NOT EXISTS dv_inventory_stock_branch_access_user_idx
  ON public.dv_accounting_inventory_stock_branch_access(user_id,branch_id);
ALTER TABLE public.dv_accounting_inventory_stock_branch_access ENABLE ROW LEVEL SECURITY;
REVOKE INSERT,UPDATE,DELETE ON public.dv_accounting_inventory_stock_branch_access FROM anon,authenticated;
GRANT SELECT ON public.dv_accounting_inventory_stock_branch_access TO authenticated;
DROP POLICY IF EXISTS "Inventory stock branch access read" ON public.dv_accounting_inventory_stock_branch_access;
CREATE POLICY "Inventory stock branch access read" ON public.dv_accounting_inventory_stock_branch_access
  FOR SELECT TO authenticated USING (
    user_id=auth.uid() OR public.dv_accounting_current_user_role() IN ('SUPERADMIN','ADMIN')
  );
DROP TRIGGER IF EXISTS dv_inventory_stock_branch_access_audit ON public.dv_accounting_inventory_stock_branch_access;
CREATE TRIGGER dv_inventory_stock_branch_access_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.dv_accounting_inventory_stock_branch_access
  FOR EACH ROW EXECUTE FUNCTION public.dv_accounting_capture_audit_log();

CREATE OR REPLACE FUNCTION public.dv_accounting_can_manage_inventory_stock(p_branch_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    public.dv_accounting_current_user_role() IN ('SUPERADMIN','ADMIN')
    OR EXISTS (
      SELECT 1 FROM public.dv_accounting_user_permission_overrides u
      WHERE u.user_id=auth.uid() AND u.permission_code='inventory.manage' AND u.allowed=true
    )
    OR EXISTS (
      SELECT 1 FROM public.dv_accounting_user_profiles p
      JOIN public.dv_accounting_role_permission_rules r ON upper(r.role)=upper(p.role)
      WHERE p.user_id=auth.uid() AND p.active=true
        AND r.permission_code='inventory.manage' AND r.allowed=true
    )
    OR (
      EXISTS (SELECT 1 FROM public.dv_accounting_user_profiles p
              WHERE p.user_id=auth.uid() AND p.active=true)
      AND EXISTS (SELECT 1 FROM public.dv_accounting_user_permission_overrides u
                  WHERE u.user_id=auth.uid() AND u.permission_code='inventory.stock.manage'
                    AND u.allowed=true AND upper(coalesce(u.access_scope,'BRANCH'))='BRANCH')
      AND EXISTS (SELECT 1 FROM public.dv_accounting_inventory_stock_branch_access a
                  WHERE a.user_id=auth.uid() AND a.branch_id=p_branch_id)
    )
  );
$function$;
REVOKE ALL ON FUNCTION public.dv_accounting_can_manage_inventory_stock(uuid) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION public.dv_accounting_can_manage_inventory_stock_direct()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    public.dv_accounting_current_user_role() IN ('SUPERADMIN','ADMIN')
    OR EXISTS (
      SELECT 1 FROM public.dv_accounting_user_permission_overrides u
      WHERE u.user_id=auth.uid() AND u.permission_code='inventory.manage' AND u.allowed=true
    )
    OR EXISTS (
      SELECT 1 FROM public.dv_accounting_user_profiles p
      JOIN public.dv_accounting_role_permission_rules r ON upper(r.role)=upper(p.role)
      WHERE p.user_id=auth.uid() AND p.active=true
        AND r.permission_code='inventory.manage' AND r.allowed=true
    )
  );
$function$;
REVOKE ALL ON FUNCTION public.dv_accounting_can_manage_inventory_stock_direct() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dv_accounting_can_manage_inventory_stock_direct() TO authenticated;

CREATE OR REPLACE FUNCTION public.dv_accounting_set_inventory_stock_branch_access(
  p_user_id uuid,p_branch_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE v_role text; v_count integer; v_requested integer;
BEGIN
  IF auth.uid() IS NULL OR public.dv_accounting_current_user_role() NOT IN ('SUPERADMIN','ADMIN') THEN
    RAISE EXCEPTION 'Only Admin or Super Admin can assign branch stock access';
  END IF;
  IF p_user_id IS NULL OR p_user_id=auth.uid() THEN
    RAISE EXCEPTION 'Select another user to manage branch stock access';
  END IF;
  SELECT upper(role) INTO v_role FROM public.dv_accounting_user_profiles
  WHERE user_id=p_user_id AND active=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected user is not an active Back Office user'; END IF;
  IF v_role IN ('SUPERADMIN','ADMIN') THEN
    RAISE EXCEPTION 'Admin and Super Admin already have access to every branch';
  END IF;
  SELECT count(*) INTO v_requested FROM (
    SELECT DISTINCT unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS branch_id
  ) requested;
  SELECT count(*) INTO v_count FROM (
    SELECT DISTINCT unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS branch_id
  ) requested JOIN public.dv_accounting_branches b
    ON b.id=requested.branch_id AND b.active=true;
  IF v_count<>v_requested THEN RAISE EXCEPTION 'One or more selected branches are invalid or inactive'; END IF;

  DELETE FROM public.dv_accounting_inventory_stock_branch_access WHERE user_id=p_user_id;
  IF v_count=0 THEN
    DELETE FROM public.dv_accounting_user_permission_overrides
    WHERE user_id=p_user_id AND permission_code='inventory.stock.manage';
    RETURN jsonb_build_object('user_id',p_user_id,'branch_count',0,'allowed',false);
  END IF;

  INSERT INTO public.dv_accounting_user_permission_overrides
    (user_id,permission_code,allowed,access_scope,updated_at,updated_by)
  VALUES (p_user_id,'inventory.stock.manage',true,'BRANCH',now(),auth.uid())
  ON CONFLICT(user_id,permission_code) DO UPDATE
    SET allowed=true,access_scope='BRANCH',updated_at=now(),updated_by=auth.uid();

  INSERT INTO public.dv_accounting_user_permission_overrides
    (user_id,permission_code,allowed,access_scope,updated_at,updated_by)
  VALUES (p_user_id,'inventory.view',true,'ALL',now(),auth.uid())
  ON CONFLICT(user_id,permission_code) DO UPDATE
    SET allowed=true,access_scope='ALL',updated_at=now(),updated_by=auth.uid();

  INSERT INTO public.dv_accounting_inventory_stock_branch_access(user_id,branch_id,created_by)
  SELECT p_user_id,requested.branch_id,auth.uid()
  FROM (SELECT DISTINCT unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS branch_id) requested;

  RETURN jsonb_build_object('user_id',p_user_id,'branch_count',v_count,'allowed',true);
END;
$function$;
REVOKE ALL ON FUNCTION public.dv_accounting_set_inventory_stock_branch_access(uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dv_accounting_set_inventory_stock_branch_access(uuid,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.dv_accounting_adjust_inventory_branch_stock(
  p_item_id uuid,p_branch_id uuid,p_new_quantity numeric,p_reason text
) RETURNS public.dv_accounting_inventory_movements
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  v_item public.dv_accounting_inventory_items%ROWTYPE;
  v_previous numeric(12,2); v_new numeric(12,2); v_delta numeric(12,2);
  v_other_branch_total numeric(12,2); v_available_for_branch numeric(12,2); v_reason text:=btrim(coalesce(p_reason,''));
  v_movement public.dv_accounting_inventory_movements%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.dv_accounting_can_manage_inventory_stock(p_branch_id) THEN
    RAISE EXCEPTION 'You do not have permission to adjust stock at this branch';
  END IF;
  IF p_item_id IS NULL OR p_branch_id IS NULL THEN RAISE EXCEPTION 'Select an inventory item and branch'; END IF;
  IF p_new_quantity IS NULL OR p_new_quantity<0 OR p_new_quantity>9999999999.99 THEN
    RAISE EXCEPTION 'Enter a valid stock quantity of zero or more';
  END IF;
  IF length(v_reason)<3 OR length(v_reason)>500 THEN
    RAISE EXCEPTION 'Enter a reason between 3 and 500 characters';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dv_accounting_branches WHERE id=p_branch_id AND active=true) THEN
    RAISE EXCEPTION 'The selected branch is inactive or unavailable';
  END IF;
  SELECT * INTO v_item FROM public.dv_accounting_inventory_items
  WHERE id=p_item_id AND is_active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The inventory item is inactive or unavailable'; END IF;

  INSERT INTO public.dv_accounting_inventory_branch_stock(item_id,branch_id,quantity)
  VALUES(p_item_id,p_branch_id,0) ON CONFLICT(item_id,branch_id) DO NOTHING;
  SELECT quantity INTO v_previous FROM public.dv_accounting_inventory_branch_stock
  WHERE item_id=p_item_id AND branch_id=p_branch_id FOR UPDATE;

  v_new:=round(p_new_quantity,2);
  v_delta:=v_new-v_previous;
  IF v_delta=0 THEN RAISE EXCEPTION 'The new quantity is the same as the current quantity'; END IF;
  SELECT coalesce(sum(quantity),0) INTO v_other_branch_total
  FROM public.dv_accounting_inventory_branch_stock
  WHERE item_id=p_item_id AND branch_id<>p_branch_id;
  v_available_for_branch:=greatest(0,v_item.stock_quantity-v_other_branch_total);
  IF v_delta>0 AND v_new>v_available_for_branch THEN
    RAISE EXCEPTION 'Not enough unallocated company stock. Receive stock or reduce another branch allocation first.';
  END IF;

  UPDATE public.dv_accounting_inventory_branch_stock
  SET quantity=v_new,updated_at=now() WHERE item_id=p_item_id AND branch_id=p_branch_id;
  -- Branch adjustments reallocate existing company stock; the company total is unchanged.

  INSERT INTO public.dv_accounting_inventory_movements
    (item_id,movement_type,quantity,returned_quantity,branch_id,transaction_date,status,
     unit_price,subtotal,hst_amount,total_amount,reference,notes,created_by,
     previous_quantity,new_quantity,adjustment_reason)
  VALUES
    (p_item_id,'ADJUSTMENT',abs(v_delta),0,p_branch_id,current_date,'COMPLETED',
     0,0,0,0,'MANUAL_STOCK_ADJUSTMENT',v_reason,auth.uid(),v_previous,v_new,v_reason)
  RETURNING * INTO v_movement;
  RETURN v_movement;
END;
$function$;
REVOKE ALL ON FUNCTION public.dv_accounting_adjust_inventory_branch_stock(uuid,uuid,numeric,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dv_accounting_adjust_inventory_branch_stock(uuid,uuid,numeric,text) TO authenticated;

DROP POLICY IF EXISTS "Inventory managers can insert branch stock" ON public.dv_accounting_inventory_branch_stock;
CREATE POLICY "Inventory managers can insert branch stock" ON public.dv_accounting_inventory_branch_stock
  FOR INSERT TO authenticated WITH CHECK (public.dv_accounting_can_manage_inventory_stock_direct());
DROP POLICY IF EXISTS "Inventory managers can update branch stock" ON public.dv_accounting_inventory_branch_stock;
CREATE POLICY "Inventory managers can update branch stock" ON public.dv_accounting_inventory_branch_stock
  FOR UPDATE TO authenticated USING (public.dv_accounting_can_manage_inventory_stock_direct())
  WITH CHECK (public.dv_accounting_can_manage_inventory_stock_direct());
DROP POLICY IF EXISTS "Inventory managers can delete branch stock" ON public.dv_accounting_inventory_branch_stock;
CREATE POLICY "Inventory managers can delete branch stock" ON public.dv_accounting_inventory_branch_stock
  FOR DELETE TO authenticated USING (public.dv_accounting_can_manage_inventory_stock_direct());
