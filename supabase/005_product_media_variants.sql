-- ZAVEQ batch 005. Run once AFTER 004_seller_workspace.sql.
-- Adds size/colour-specific stock and store-scoped product photo uploads.
begin;

create table if not exists public.product_variants (
 id uuid primary key default gen_random_uuid(),
 product_id uuid not null references public.products(id) on delete cascade,
 size text not null check (char_length(size) between 1 and 40),
 color text not null check (char_length(color) between 1 and 80),
 sku text not null default '' check (char_length(sku) <= 80),
 stock integer not null check (stock between 0 and 1000000),
 created_at timestamptz not null default now(),
 unique(product_id,size,color)
);
create index if not exists product_variants_product_idx on public.product_variants(product_id);
alter table public.product_variants enable row level security;
revoke all on public.product_variants from anon,authenticated;
grant select on public.product_variants to anon,authenticated;
drop policy if exists "Public can view published variants" on public.product_variants;
create policy "Public can view published variants" on public.product_variants for select to anon,authenticated
 using (exists (select 1 from public.products p join public.stores s on s.id=p.store_id
               where p.id=product_id and p.active and s.status='active'));

-- Atomic product + variant save. No direct browser write permissions to products/variants.
create or replace function public.zaveq_save_product_variants(
 p_store uuid,p_product uuid,p_name text,p_category text,p_price numeric,
 p_variants jsonb,p_image text,p_description text,p_active boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v jsonb; result uuid; normalized_size text; normalized_color text;
        normalized_sku text; qty integer; total_stock bigint:=0;
        unique_keys text[]:=array[]::text[]; variant_count integer;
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
 delete from public.product_variants where product_id=result;
 for v in select value from jsonb_array_elements(p_variants) loop
   insert into public.product_variants(product_id,size,color,sku,stock)
   values(result,trim(v->>'size'),trim(v->>'color'),trim(coalesce(v->>'sku','')),(v->>'stock')::integer);
 end loop;
 return result;
end $$;

-- Restricted variant inventory lookup for approved store members, including drafts.
create or replace function public.zaveq_my_product_variants(p_product uuid)
returns table(id uuid,size text,color text,sku text,stock integer)
language plpgsql stable security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not exists (
   select 1 from public.products p join public.store_memberships m on m.store_id=p.store_id
   where p.id=p_product and m.user_id=(select auth.uid())
 ) then raise exception 'Not authorised to inspect this product'; end if;
 return query select v.id,v.size,v.color,v.sku,v.stock
  from public.product_variants v where v.product_id=p_product order by v.created_at,v.id;
end $$;

revoke all on function public.zaveq_save_product_variants(uuid,uuid,text,text,numeric,jsonb,text,text,boolean),
 public.zaveq_my_product_variants(uuid) from public,anon;
grant execute on function public.zaveq_save_product_variants(uuid,uuid,text,text,numeric,jsonb,text,text,boolean),
 public.zaveq_my_product_variants(uuid) to authenticated;

-- Public image bucket: uploaded photos are visible to everyone, not confidential documents.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('zaveq-product-images','zaveq-product-images',true,5242880,
 array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;

-- Require an authenticated owner/manager of store UUID = first folder segment.
-- Generated filenames and store-scoped paths are enforced by the browser upload flow.
drop policy if exists "ZAVEQ approved sellers upload photos" on storage.objects;
create policy "ZAVEQ approved sellers upload photos" on storage.objects
for insert to authenticated with check (
 bucket_id='zaveq-product-images' and
 (storage.foldername(name))[1] is not null and
 exists (select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
   where m.store_id::text=(storage.foldername(name))[1]
     and m.user_id=(select auth.uid()) and m.role in ('owner','manager') and s.status='active')
);
-- No client update/delete storage policies in this batch (uploads use unique names).
commit;
