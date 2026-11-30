-- Allow ADMIN, SUPERADMIN, and explicitly assigned users to correct stock counts by branch.
insert into public.dv_accounting_permission_catalog(code,module,label,description,sort_order)
values ('inventory.stock.manage','Inventory Control','Edit branch stock','Adjust on-hand stock quantities for individual branches. Every change is recorded in inventory movement history.',82)
on conflict(code) do update set module=excluded.module,label=excluded.label,description=excluded.description,sort_order=excluded.sort_order;

create or replace function public.dv_set_inventory_branch_stock(
 p_item_id uuid,
 p_branch_id uuid,
 p_quantity numeric,
 p_notes text default null
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
 v_user uuid:=auth.uid();
 v_role text;
 v_current numeric:=0;
 v_global numeric:=0;
 v_delta numeric:=0;
 v_item_name text;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if p_quantity is null or p_quantity<0 then raise exception 'Stock quantity must be zero or greater'; end if;
 select upper(coalesce(role,'')) into v_role from public.dv_accounting_user_profiles where user_id=v_user limit 1;
 if coalesce(v_role,'') not in ('ADMIN','SUPERADMIN')
   and not exists(select 1 from public.dv_accounting_user_permission_overrides where user_id=v_user and permission_code='inventory.stock.manage' and allowed=true) then
   raise exception 'You do not have permission to edit branch stock';
 end if;
 select stock_quantity,item_name into v_global,v_item_name
 from public.dv_accounting_inventory_items where id=p_item_id for update;
 if not found then raise exception 'Inventory item not found'; end if;
 if not exists(select 1 from public.dv_accounting_branches where id=p_branch_id) then
   raise exception 'Branch not found';
 end if;
 select quantity into v_current from public.dv_accounting_inventory_branch_stock
 where item_id=p_item_id and branch_id=p_branch_id for update;
 if not found then v_current:=0; end if;
 v_delta:=round(p_quantity-v_current,2);
 if v_delta=0 then return jsonb_build_object('success',true,'changed',false,'message','No stock quantity change was needed.'); end if;
 if v_global+v_delta<0 then raise exception 'This adjustment would make company-wide stock negative'; end if;
 insert into public.dv_accounting_inventory_branch_stock(item_id,branch_id,quantity,updated_at)
 values(p_item_id,p_branch_id,p_quantity,now())
 on conflict(item_id,branch_id) do update set quantity=excluded.quantity,updated_at=now();
 update public.dv_accounting_inventory_items set stock_quantity=v_global+v_delta,updated_at=now() where id=p_item_id;
 insert into public.dv_accounting_inventory_movements(
   item_id,movement_type,quantity,returned_quantity,branch_id,transaction_date,status,
   notes,created_by,created_at,updated_at
 ) values (
   p_item_id,'ADJUSTMENT',abs(v_delta),0,p_branch_id,current_date,'COMPLETED',
   concat('Branch stock count: ',v_current,' → ',p_quantity,case when nullif(trim(p_notes),'') is not null then ' · '||trim(p_notes) else '' end),
   v_user,now(),now()
 );
 return jsonb_build_object('success',true,'changed',true,'item_name',v_item_name,'previous_quantity',v_current,'new_quantity',p_quantity,'company_stock',v_global+v_delta);
end;
$$;
revoke all on function public.dv_set_inventory_branch_stock(uuid,uuid,numeric,text) from public;
grant execute on function public.dv_set_inventory_branch_stock(uuid,uuid,numeric,text) to authenticated;
