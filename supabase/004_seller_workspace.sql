begin;

create or replace function public.zaveq_pending_applications()
returns table(id uuid, owner_id uuid, name text, city text, kind text, description text, email text, status text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_zaveq_admin() then raise exception 'Administrator access required'; end if;
  return query select a.id,a.owner_id,a.name,a.city,a.kind,a.description,a.email,a.status,a.created_at
    from public.seller_applications a where a.status='pending' order by a.created_at asc;
end $$;

create or replace function public.zaveq_review_application(p_application uuid, p_approve boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.seller_applications%rowtype; s uuid;
begin
  if (select auth.uid()) is null or not public.is_zaveq_admin() then raise exception 'Administrator access required'; end if;
  select * into a from public.seller_applications where id=p_application and status='pending' for update;
  if not found then raise exception 'Application is no longer pending'; end if;
  if p_approve then
    insert into public.stores(name,kind,city,description,status)
      values(a.name,a.kind,a.city,a.description,'active') returning id into s;
    insert into public.store_memberships(store_id,user_id,role) values(s,a.owner_id,'owner');
  end if;
  update public.seller_applications set status=case when p_approve then 'approved' else 'rejected' end where id=p_application;
  return s;
end $$;

create or replace function public.zaveq_my_stores()
returns table(id uuid,name text,kind text,city text,status text)
language sql stable security definer set search_path = '' as $$
 select s.id,s.name,s.kind,s.city,s.status from public.stores s
 join public.store_memberships m on m.store_id=s.id
 where m.user_id=(select auth.uid()) order by s.name
$$;

create or replace function public.zaveq_my_products(p_store uuid)
returns table(id uuid,store_id uuid,name text,category text,price numeric,stock integer,sizes text[],color text,image text,description text,active boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not exists(
   select 1 from public.store_memberships where store_id=p_store and user_id=(select auth.uid())
 ) then raise exception 'Not a member of this store'; end if;
 return query select p.id,p.store_id,p.name,p.category,p.price,p.stock,p.sizes,p.color,p.image,p.description,p.active
 from public.products p where p.store_id=p_store order by p.created_at desc;
end $$;

create or replace function public.zaveq_save_product(
 p_store uuid,p_product uuid,p_name text,p_category text,p_price numeric,p_stock integer,
 p_sizes text[],p_color text,p_image text,p_description text,p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
 if (select auth.uid()) is null or not exists(
  select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
  where m.store_id=p_store and m.user_id=(select auth.uid())
  and m.role in ('owner','manager') and s.status='active'
 ) then raise exception 'Active seller permission required'; end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 180
   or p_category not in ('Women','Men','Shoes','Accessories')
   or p_price is null or p_price<0 or p_price>10000000
   or p_stock is null or p_stock<0 or p_stock>1000000
   or coalesce(array_length(p_sizes,1),0) not between 1 and 20
   or length(coalesce(p_description,''))>4000
   or length(coalesce(p_color,''))>80
   or length(coalesce(p_image,''))>1000
   or not (coalesce(p_image,'') like 'https://%' or coalesce(p_image,'') like '/products/%')
 then raise exception 'Invalid product details'; end if;
 if p_product is null then
   insert into public.products(store_id,name,category,price,stock,sizes,color,image,description,active)
   values(p_store,trim(p_name),p_category,p_price,p_stock,p_sizes,coalesce(p_color,''),p_image,coalesce(p_description,''),p_active)
   returning id into result;
 else
   update public.products set name=trim(p_name),category=p_category,price=p_price,stock=p_stock,
    sizes=p_sizes,color=coalesce(p_color,''),image=p_image,description=coalesce(p_description,''),active=p_active
   where id=p_product and store_id=p_store returning id into result;
   if result is null then raise exception 'Product not found in your store'; end if;
 end if;
 return result;
end $$;

revoke all on function public.zaveq_pending_applications(),public.zaveq_review_application(uuid,boolean),
 public.zaveq_my_stores(),public.zaveq_my_products(uuid),
 public.zaveq_save_product(uuid,uuid,text,text,numeric,integer,text[],text,text,text,boolean) from public;
grant execute on function public.zaveq_pending_applications(),public.zaveq_review_application(uuid,boolean),
 public.zaveq_my_stores(),public.zaveq_my_products(uuid),
 public.zaveq_save_product(uuid,uuid,text,text,numeric,integer,text[],text,text,text,boolean) to authenticated;
commit;
