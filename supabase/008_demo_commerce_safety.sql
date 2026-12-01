-- ZAVÉQ 008: targeted simulated-commerce safety patch.
-- Based on verified definitions in ZAVÉQ migrations 005 and 006.
-- IMPORTANT: run on NAVHERA/zaveq ONLY, after 001-006.
-- Apply the matching CommercePanel.tsx frontend patch before using checkout.
-- Existing historical cancellations are NOT retroactively reconciled.
-- REVIEW THIS SCRIPT before execution. This migration modifies schema/functions.
begin;
-- Retain variant IDs referenced by orders; retire removed sizes/colours instead.
alter table public.product_variants
 add column if not exists archived boolean not null default false;
-- Hide retired variants from public lookups.
drop policy if exists "Public can view published variants" on public.product_variants;
create policy "Public can view published variants" on public.product_variants
for select to anon,authenticated using (
 not archived and exists (
   select 1 from public.products p join public.stores s on s.id=p.store_id
   where p.id=product_id and p.active and s.status='active'
 )
);
-- Restrict previous seller variant listing RPC to unarchived records; product editor
-- will not accidentally revive a discontinued size/colour unless re-added.
create or replace function public.zaveq_my_product_variants(p_product uuid)
returns table(id uuid,size text,color text,sku text,stock integer)
language plpgsql stable security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not exists (
   select 1 from public.products p join public.store_memberships m on m.store_id=p.store_id
   where p.id=p_product and m.user_id=(select auth.uid())
 ) then raise exception 'Not authorised to inspect this product'; end if;
 return query select v.id,v.size,v.color,v.sku,v.stock
  from public.product_variants v where v.product_id=p_product and not v.archived
  order by v.created_at,v.id;
end $$;
-- Require stable per-click request identifiers for simulated orders.
alter table public.zaveq_orders
 add column if not exists checkout_request_id uuid;
create unique index if not exists zaveq_order_one_request_per_buyer
 on public.zaveq_orders(buyer_id,checkout_request_id)
 where checkout_request_id is not null;

create or replace function public.zaveq_save_product_variants(
 p_store uuid,p_product uuid,p_name text,p_category text,p_price numeric,
 p_variants jsonb,p_image text,p_description text,p_active boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v jsonb; result uuid; normalized_size text; normalized_color text;
        normalized_sku text; qty integer; total_stock bigint:=0;
        unique_keys text[]:=array[]::text[]; variant_count integer; existing_variant uuid;
begin
 if (select auth.uid()) is null or not exists (
    select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
    where m.user_id=(select auth.uid()) and m.store_id=p_store
      and m.role in ('owner','manager') and s.status='active'
 ) then raise exception 'Active seller permission required'; end if;
 if char_length(trim(coalesce(p_name,''))) not between 2 and 180
    or p_category not in ('Women','Men','Shoes','Accessories')
    or p_price is null or p_price<0 or p_price>10000000
    or char_length(coalesce(p_description,''))>4000
    or char_length(coalesce(p_image,''))>1000
    or not (coalesce(p_image,'') like 'https://%' or coalesce(p_image,'') like '/products/%')
 then raise exception 'Invalid product details'; end if;
 if p_variants is null or jsonb_typeof(p_variants)<>'array' then
   raise exception 'Variants must be an array'; end if;
 variant_count:=jsonb_array_length(p_variants);
 if variant_count not between 1 and 50 then raise exception 'Provide 1 to 50 product variants'; end if;
 -- Validate everything before modifying the product.
 for v in select value from jsonb_array_elements(p_variants) loop
   if jsonb_typeof(v)<>'object' then raise exception 'Invalid variant'; end if;
   normalized_size:=trim(coalesce(v->>'size',''));
   normalized_color:=trim(coalesce(v->>'color',''));
   normalized_sku:=trim(coalesce(v->>'sku',''));
   if char_length(normalized_size) not between 1 and 40 or char_length(normalized_color) not between 1 and 80
      or char_length(normalized_sku)>80 or coalesce(v->>'stock','') !~ '^[0-9]{1,7}$'
   then raise exception 'Invalid size, colour, SKU or stock'; end if;
   qty:=(v->>'stock')::integer;
   if qty>1000000 then raise exception 'Variant stock cannot exceed 1000000'; end if;
   if (lower(normalized_size)||'|'||lower(normalized_color))=any(unique_keys) then
      raise exception 'Duplicate size/colour combination'; end if;
   unique_keys:=array_append(unique_keys,lower(normalized_size)||'|'||lower(normalized_color));
   total_stock:=total_stock+qty;
 end loop;
 if total_stock>1000000 then raise exception 'Total stock exceeds limit'; end if;
 -- Lock the product row before changing its variants. Keep sold variant IDs stable.
 if p_product is not null then
   perform 1 from public.products where id=p_product and store_id=p_store for update;
   if not found then raise exception 'Product not found in your store'; end if;
 end if;
 if p_product is null then
   insert into public.products(store_id,name,category,price,stock,sizes,color,image,description,active)
   values(p_store,trim(p_name),p_category,p_price,total_stock,
     array(select distinct value->>'size' from jsonb_array_elements(p_variants)),
     coalesce(p_variants->0->>'color',''),p_image,coalesce(p_description,''),coalesce(p_active,false))
   returning id into result;
 else
   update public.products set name=trim(p_name),category=p_category,price=p_price,stock=total_stock,
       sizes=array(select distinct value->>'size' from jsonb_array_elements(p_variants)),
       color=coalesce(p_variants->0->>'color',''),image=p_image,
       description=coalesce(p_description,''),active=coalesce(p_active,false)
   where id=p_product and store_id=p_store returning id into result;
   if result is null then raise exception 'Product not found in your store'; end if;
 end if;
 -- Retire removed variants without destroying order-history foreign keys.
 -- New checkouts refuse archived variants, even if a historical row remains.
 update public.product_variants pv set archived=true,stock=0
 where pv.product_id=result and not exists (
   select 1 from jsonb_array_elements(p_variants) x
   where lower(trim(x->>'size'))=lower(pv.size)
     and lower(trim(x->>'color'))=lower(pv.color)
 );
 for v in select value from jsonb_array_elements(p_variants) loop
   normalized_size:=trim(v->>'size');normalized_color:=trim(v->>'color');
   select pv.id into existing_variant from public.product_variants pv
   where pv.product_id=result
     and lower(pv.size)=lower(normalized_size)
     and lower(pv.color)=lower(normalized_color)
   order by pv.created_at,pv.id limit 1 for update;
   if existing_variant is not null then
      update public.product_variants
      set size=normalized_size,color=normalized_color,
          sku=trim(coalesce(v->>'sku','')),
          stock=(v->>'stock')::integer,archived=false
      where id=existing_variant;
   else
      insert into public.product_variants(product_id,size,color,sku,stock,archived)
      values(result,normalized_size,normalized_color,trim(coalesce(v->>'sku','')),
             (v->>'stock')::integer,false);
   end if;
 end loop;
 -- Keep the cached product total consistent with persisted active variants.
 update public.products set stock=(
   select coalesce(sum(pv.stock),0)::integer from public.product_variants pv
   where pv.product_id=result and not pv.archived
 ) where id=result;
 return result;
end $$;

create or replace function public.zaveq_place_demo_order(
 p_address uuid,p_items jsonb,p_delivery jsonb,p_request uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=(select auth.uid()); addr public.customer_addresses%rowtype;
 it jsonb; shipping jsonb; p public.products%rowtype; v public.product_variants%rowtype;
 s public.stores%rowtype; dp public.delivery_providers%rowtype;
 order_id uuid; ship_id uuid; store_id uuid; candidate_id uuid;
 qty integer; subtotal numeric(12,2):=0; shipping_sum numeric(12,2):=0;
 store_ids uuid[]:=array[]::uuid[]; id_str text; item_count integer:=0;
begin
 if uid is null then raise exception 'Sign in to check out'; end if;
 if p_request is null then raise exception 'Missing checkout request ID'; end if;
 -- Serialise retries for the same customer + request, even across browser tabs.
 perform pg_catalog.pg_advisory_xact_lock(
   pg_catalog.hashtextextended(uid::text || ':' || p_request::text,0)
 );
 select id into order_id from public.zaveq_orders
 where buyer_id=uid and checkout_request_id=p_request;
 if found then return order_id; end if;
 select * into addr from public.customer_addresses where id=p_address and user_id=uid;
 if not found then raise exception 'Select a saved delivery address'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 40 then
   raise exception 'Provide 1 to 40 order lines'; end if;
 if p_delivery is null or jsonb_typeof(p_delivery)<>'object' then raise exception 'Choose delivery for every store'; end if;
 -- Lock variant rows in deterministic order to protect inventory from concurrent checkouts.
 for v in select pv.* from public.product_variants pv
   where pv.id in (select (x->>'variant_id')::uuid from jsonb_array_elements(p_items) x
      where (x->>'variant_id') ~ '^[0-9a-fA-F-]{36}$')
   order by pv.id for update
 loop null; end loop;
 for it in select value from jsonb_array_elements(p_items) loop
   item_count:=item_count+1;
   if coalesce(it->>'variant_id','') !~ '^[0-9a-fA-F-]{36}$' or coalesce(it->>'qty','') !~ '^[0-9]{1,2}$' then
     raise exception 'Invalid product variant or quantity'; end if;
   qty:=(it->>'qty')::integer;
   if qty not between 1 and 50 then raise exception 'Quantity must be between 1 and 50'; end if;
   select * into v from public.product_variants where id=(it->>'variant_id')::uuid;
   if not found then raise exception 'Product variant does not exist'; end if;
   select * into p from public.products where id=v.product_id;
   select * into s from public.stores where id=p.store_id;
   if p.active is distinct from true or s.status <> 'active' then raise exception 'Product unavailable'; end if;
   if v.archived then raise exception 'Product variant is no longer available'; end if;
   if v.stock<qty then raise exception 'Insufficient stock for % (%)',p.name,v.size; end if;
   -- Combined quantity check handles repeated variant lines.
   if (select sum((x->>'qty')::int) from jsonb_array_elements(p_items) x where x->>'variant_id'=v.id::text)>v.stock then
     raise exception 'Requested quantity exceeds stock for %',p.name; end if;
   subtotal:=subtotal+(p.price*qty);
   if not (s.id=any(store_ids)) then store_ids:=array_append(store_ids,s.id); end if;
 end loop;
 if cardinality(store_ids)>15 then raise exception 'Too many stores in one order'; end if;
 -- Validate delivery options and calculate real configured fees server-side.
 foreach store_id in array store_ids loop
   id_str:=p_delivery->>store_id::text;
   if id_str is null then raise exception 'Choose delivery for every store'; end if;
   select * into dp from public.delivery_providers where id=id_str and enabled=true;
   if not found then raise exception 'Delivery provider unavailable'; end if;
   select * into s from public.stores where id=store_id;
   if dp.scope='same-city' and lower(trim(s.city))<>lower(trim(addr.city)) then
     raise exception 'Selected courier does not serve this destination'; end if;
   shipping_sum:=shipping_sum+dp.fee;
 end loop;
 insert into public.zaveq_orders(buyer_id,address_id,delivery_snapshot,subtotal,delivery_total,total,checkout_request_id)
 values(uid,addr.id,jsonb_build_object('recipient',addr.recipient,'phone',addr.phone,'city',addr.city,'area',addr.area,'landmark',addr.landmark),subtotal,shipping_sum,subtotal+shipping_sum,p_request)
 returning id into order_id;
 foreach store_id in array store_ids loop
   select * into dp from public.delivery_providers where id=p_delivery->>store_id::text;
   insert into public.zaveq_shipments(order_id,store_id,delivery_provider_id,provider_name,fee)
   values(order_id,store_id,dp.id,dp.name,dp.fee) returning id into ship_id;
   insert into public.zaveq_order_events(shipment_id,actor_id,to_status) values(ship_id,uid,'placed');
   for it in select value from jsonb_array_elements(p_items) loop
     select * into v from public.product_variants where id=(it->>'variant_id')::uuid;
     select * into p from public.products where id=v.product_id;
     if p.store_id<>store_id then continue; end if;
     qty:=(it->>'qty')::integer;
     insert into public.zaveq_order_items(shipment_id,product_id,variant_id,product_name,size,color,qty,unit_price,line_total)
       values(ship_id,p.id,v.id,p.name,v.size,v.color,qty,p.price,p.price*qty);
     update public.product_variants set stock=stock-qty where id=v.id;
     update public.products set stock=stock-qty where id=p.id;
   end loop;
 end loop;
 delete from public.customer_carts where user_id=uid;
 return order_id;
end $$;

create or replace function public.zaveq_set_shipment_status(p_shipment uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare sh public.zaveq_shipments%rowtype; old text; oi record;
begin
 select * into sh from public.zaveq_shipments where id=p_shipment for update;
 if not found then raise exception 'Shipment not found'; end if;
 if not exists(select 1 from public.store_memberships m where m.store_id=sh.store_id and m.user_id=(select auth.uid()) and m.role in ('owner','manager'))
  and not public.is_zaveq_admin() then raise exception 'Not authorised to manage this shipment'; end if;
 old:=sh.status;
 if not ((old='placed' and p_status in ('accepted','cancelled')) or
          (old='accepted' and p_status in ('packing','cancelled')) or
          (old='packing' and p_status in ('ready','cancelled')) or
          (old='ready' and p_status='dispatched') or
          (old='dispatched' and p_status='delivered')) then raise exception 'Invalid status transition'; end if;
 -- A locked shipment can be cancelled only once. Restore each order item's
 -- inventory in this same transaction; retries cannot double-credit stock.
 if p_status='cancelled' then
   for oi in select i.variant_id,i.product_id,sum(i.qty)::integer as qty
     from public.zaveq_order_items i where i.shipment_id=p_shipment
     group by i.variant_id,i.product_id order by i.variant_id
   loop
     update public.product_variants set stock=stock+oi.qty where id=oi.variant_id;
     if not found then raise exception 'Order inventory reference missing'; end if;
     -- Product stock counts only active variants. Archived order variants
     -- retain their returned units without becoming purchasable.
     update public.products set stock=(
       select coalesce(sum(pv.stock),0)::integer from public.product_variants pv
       where pv.product_id=oi.product_id and not pv.archived
     ) where id=oi.product_id;
     if not found then raise exception 'Order product reference missing'; end if;
   end loop;
 end if;
 update public.zaveq_shipments set status=p_status where id=p_shipment;
 insert into public.zaveq_order_events(shipment_id,actor_id,from_status,to_status)
 values(p_shipment,(select auth.uid()),old,p_status);
end $$;

-- Disable direct execution of legacy 3-argument checkout: it cannot deduplicate retries.
revoke all on function public.zaveq_place_demo_order(uuid,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.zaveq_place_demo_order(uuid,jsonb,jsonb,uuid)
 from public,anon,authenticated;
grant execute on function public.zaveq_place_demo_order(uuid,jsonb,jsonb,uuid)
 to authenticated;
-- Privileges for replaced existing functions are preserved; enforce authenticated only.
revoke all on function public.zaveq_save_product_variants(uuid,uuid,text,text,numeric,jsonb,text,text,boolean),
 public.zaveq_set_shipment_status(uuid,text),public.zaveq_my_product_variants(uuid)
 from public,anon;
grant execute on function public.zaveq_save_product_variants(uuid,uuid,text,text,numeric,jsonb,text,text,boolean),
 public.zaveq_set_shipment_status(uuid,text),public.zaveq_my_product_variants(uuid)
 to authenticated;
commit;
