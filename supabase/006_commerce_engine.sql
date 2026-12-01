-- ZAVÉQ RELEASE 01, migration 006. Requires 001 through 005 to have succeeded.
-- SIMULATED COMMERCE ONLY. No payments, real bookings or payout logic.
-- Execute on the dedicated NAVHERA/zaveq project after reviewing the whole script.
begin;

create table if not exists public.customer_addresses (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 label text not null default 'Home' check(length(label) between 1 and 40),
 recipient text not null check(length(recipient) between 2 and 120),
 phone text not null check(length(phone) between 6 and 30),
 city text not null check(length(city) between 1 and 80),
 area text not null check(length(area) between 1 and 120),
 landmark text not null default '' check(length(landmark)<=240),
 created_at timestamptz not null default now()
);
create index if not exists zaveq_addresses_user_idx on public.customer_addresses(user_id);

create table if not exists public.customer_carts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 items jsonb not null default '[]'::jsonb check(jsonb_typeof(items)='array' and pg_column_size(items)<100000),
 updated_at timestamptz not null default now()
);

create table if not exists public.zaveq_orders (
 id uuid primary key default gen_random_uuid(), buyer_id uuid not null references auth.users(id),
 address_id uuid references public.customer_addresses(id) on delete set null,
 delivery_snapshot jsonb not null, subtotal numeric(12,2) not null,
 delivery_total numeric(12,2) not null, total numeric(12,2) not null,
 payment_status text not null default 'demo_unpaid' check(payment_status='demo_unpaid'),
 created_at timestamptz not null default now()
);
create index if not exists zaveq_orders_buyer_created_idx on public.zaveq_orders(buyer_id,created_at desc);
create table if not exists public.zaveq_shipments (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references public.zaveq_orders(id) on delete cascade,
 store_id uuid not null references public.stores(id),
 delivery_provider_id text references public.delivery_providers(id),
 provider_name text not null,
 fee numeric(12,2) not null,
 status text not null default 'placed' check(status in ('placed','accepted','packing','ready','dispatched','delivered','cancelled')),
 created_at timestamptz not null default now(), unique(order_id,store_id)
);
create index if not exists zaveq_shipments_store_idx on public.zaveq_shipments(store_id,created_at desc);
create table if not exists public.zaveq_order_items (
 id uuid primary key default gen_random_uuid(), shipment_id uuid not null references public.zaveq_shipments(id) on delete cascade,
 product_id uuid not null references public.products(id), variant_id uuid not null references public.product_variants(id),
 product_name text not null, size text not null, color text not null,
 qty integer not null check(qty between 1 and 50), unit_price numeric(12,2) not null,
 line_total numeric(12,2) not null
);
create table if not exists public.zaveq_order_events (
 id bigint generated always as identity primary key, shipment_id uuid not null references public.zaveq_shipments(id) on delete cascade,
 actor_id uuid references auth.users(id), from_status text, to_status text not null,
 created_at timestamptz not null default now()
);

alter table public.customer_addresses enable row level security;
alter table public.customer_carts enable row level security;
alter table public.zaveq_orders enable row level security;
alter table public.zaveq_shipments enable row level security;
alter table public.zaveq_order_items enable row level security;
alter table public.zaveq_order_events enable row level security;
revoke all on public.customer_addresses,public.customer_carts,public.zaveq_orders,
 public.zaveq_shipments,public.zaveq_order_items,public.zaveq_order_events from anon,authenticated;
grant select,insert,update,delete on public.customer_addresses to authenticated;
grant select,insert,update,delete on public.customer_carts to authenticated;
drop policy if exists zaveq_customer_address_isolation on public.customer_addresses;
create policy zaveq_customer_address_isolation on public.customer_addresses for all to authenticated
 using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
drop policy if exists zaveq_customer_cart_isolation on public.customer_carts;
create policy zaveq_customer_cart_isolation on public.customer_carts for all to authenticated
 using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
-- No client grants on orders, shipments, lines, or audit log. Use scoped RPCs below.

create or replace function public.zaveq_place_demo_order(
 p_address uuid,p_items jsonb,p_delivery jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=(select auth.uid()); addr public.customer_addresses%rowtype;
 it jsonb; shipping jsonb; p public.products%rowtype; v public.product_variants%rowtype;
 s public.stores%rowtype; dp public.delivery_providers%rowtype;
 order_id uuid; ship_id uuid; store_id uuid; candidate_id uuid;
 qty integer; subtotal numeric(12,2):=0; shipping_sum numeric(12,2):=0;
 store_ids uuid[]:=array[]::uuid[]; id_str text; item_count integer:=0;
begin
 if uid is null then raise exception 'Sign in to check out'; end if;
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
 insert into public.zaveq_orders(buyer_id,address_id,delivery_snapshot,subtotal,delivery_total,total)
 values(uid,addr.id,jsonb_build_object('recipient',addr.recipient,'phone',addr.phone,'city',addr.city,'area',addr.area,'landmark',addr.landmark),subtotal,shipping_sum,subtotal+shipping_sum)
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

create or replace function public.zaveq_my_demo_orders()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(
  jsonb_build_object(
   'id',o.id,'created_at',o.created_at,'total',o.total,
   'subtotal',o.subtotal,'delivery_total',o.delivery_total,
   'payment_status',o.payment_status,
   'shipments',(
     select coalesce(jsonb_agg(
       jsonb_build_object(
         'id',sh.id,'store',st.name,'status',sh.status,
         'provider',sh.provider_name,'fee',sh.fee,
         'items',(
           select coalesce(jsonb_agg(jsonb_build_object(
             'name',oi.product_name,'size',oi.size,'color',oi.color,
             'qty',oi.qty,'price',oi.unit_price
           )),'[]'::jsonb)
           from public.zaveq_order_items oi where oi.shipment_id=sh.id
         )
       )
     ),'[]'::jsonb)
     from public.zaveq_shipments sh
     join public.stores st on st.id=sh.store_id
     where sh.order_id=o.id
   )
  ) order by o.created_at desc
 ),'[]'::jsonb)
 from public.zaveq_orders o where o.buyer_id=(select auth.uid());
$$;

create or replace function public.zaveq_seller_orders(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.store_memberships
   where store_id=p_store and user_id=(select auth.uid())) and not public.is_zaveq_admin() then
   raise exception 'Store access denied'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('shipment_id',sh.id,'created_at',sh.created_at,'status',sh.status,
    'provider',sh.provider_name,'order_id',sh.order_id,
    'destination',o.delivery_snapshot->>'city',
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',i.product_name,'size',i.size,'color',i.color,'qty',i.qty)),'[]'::jsonb)
       from public.zaveq_order_items i where i.shipment_id=sh.id)) order by sh.created_at desc),'[]'::jsonb)
 into result from public.zaveq_shipments sh join public.zaveq_orders o on o.id=sh.order_id where sh.store_id=p_store;
 return result;
end $$;

create or replace function public.zaveq_set_shipment_status(p_shipment uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare sh public.zaveq_shipments%rowtype; old text;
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
 -- For launch, cancelled demo shipments need manual stock reconciliation; avoid misleading automatic refunds.
 update public.zaveq_shipments set status=p_status where id=p_shipment;
 insert into public.zaveq_order_events(shipment_id,actor_id,from_status,to_status)
 values(p_shipment,(select auth.uid()),old,p_status);
end $$;

create or replace function public.zaveq_admin_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare x jsonb;
begin
 if not public.is_zaveq_admin() then raise exception 'Admin permission required'; end if;
 select jsonb_build_object('customers',(select count(*) from auth.users),
  'stores',(select count(*) from public.stores),
  'pending_applications',(select count(*) from public.seller_applications where status='pending'),
  'published_products',(select count(*) from public.products where active),
  'demo_orders',(select count(*) from public.zaveq_orders),
  'demo_order_value',(select coalesce(sum(total),0) from public.zaveq_orders)) into x;
 return x;
end $$;

revoke all on function public.zaveq_place_demo_order(uuid,jsonb,jsonb),public.zaveq_my_demo_orders(),
 public.zaveq_seller_orders(uuid),public.zaveq_set_shipment_status(uuid,text),public.zaveq_admin_overview() from public,anon;
grant execute on function public.zaveq_place_demo_order(uuid,jsonb,jsonb),public.zaveq_my_demo_orders(),
 public.zaveq_seller_orders(uuid),public.zaveq_set_shipment_status(uuid,text),public.zaveq_admin_overview() to authenticated;
commit;
