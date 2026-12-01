import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { money } from './data';
import SellerOrders from './SellerOrders';

type Store = {id:string;name:string;city:string;kind:string;status:string};
type Application = {id:string;name:string;city:string;kind:string;description:string;email:string;created_at:string};
type Listing = {id:string;store_id:string;name:string;category:string;price:number;stock:number;sizes:string[];color:string;image:string;description:string;active:boolean};
type Variant = {id?:string; size:string; color:string; sku:string; stock:number};
type Draft = {id:string|null;name:string;category:string;price:string;image:string;description:string;active:boolean};
const blank:Draft = {id:null,name:'',category:'Women',price:'',image:'/products/blazer.svg',description:'',active:false};
const starterVariant:Variant = {size:'One size',color:'Default',sku:'',stock:0};
function errorText(error:unknown){return error instanceof Error?error.message:String(error)}

// RFC4180-style CSV reader for small seller import files (comma, quoted cells, escaped quotes).
function parseCsv(source:string):string[][]{
 const out:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<source.length;i++){
  const c=source[i];if(c==='"'){if(quoted&&source[i+1]==='"'){cell+='"';i++}else quoted=!quoted}
  else if(c===','&&!quoted){row.push(cell);cell=''}
  else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&source[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))out.push(row);row=[];cell=''}
  else cell+=c;
 }
 if(quoted)throw Error('CSV contains an unmatched quote.');row.push(cell);if(row.some(x=>x.trim()))out.push(row);return out;
}
export default function SellerWorkspace({session,isAdmin,onCatalogueChanged}:{session:Session|null;isAdmin:boolean;onCatalogueChanged:()=>Promise<void>}){
 const [stores,setStores]=useState<Store[]>([]),[selected,setSelected]=useState(''),[listings,setListings]=useState<Listing[]>([]),[applications,setApplications]=useState<Application[]>([]);
 const [draft,setDraft]=useState<Draft>(blank),[variants,setVariants]=useState<Variant[]>([{...starterVariant}]);
 const [tab,setTab]=useState<'products'|'applications'|'orders'>('products'),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const [uploadFile,setUploadFile]=useState<File|null>(null),[uploadPreview,setUploadPreview]=useState<string|null>(null);
 const reload=useCallback(async()=>{
  if(!supabase||!session)return;
  const {data:my,error:myError}=await supabase.rpc('zaveq_my_stores');
  if(myError)throw myError;
  const rows=(my||[]) as Store[];
  setStores(rows);setSelected(old=>rows.some(x=>x.id===old)?old:rows[0]?.id||'');
  if(isAdmin){const {data:apps,error:appsError}=await supabase.rpc('zaveq_pending_applications');if(appsError)throw appsError;setApplications((apps||[]) as Application[])}
 },[session,isAdmin]);
 useEffect(()=>{void reload().catch(e=>setError(errorText(e)))},[reload]);
 useEffect(()=>{
  if(!supabase||!session||!selected){setListings([]);return;}
  let alive=true;
  void supabase.rpc('zaveq_my_products',{p_store:selected}).then(({data,error})=>{
    if(!alive)return;
    if(error)setError(error.message);else setListings(((data||[]) as Listing[]).map(p=>({...p,price:Number(p.price)})));
  });return()=>{alive=false};
 },[session,selected,notice]);
 useEffect(()=>()=>{if(uploadPreview)URL.revokeObjectURL(uploadPreview)},[uploadPreview]);
 function clear(){setDraft(blank);setVariants([{...starterVariant}]);setUploadFile(null);setUploadPreview(null)}
 function choosePhoto(e:ChangeEvent<HTMLInputElement>){
  const file=e.target.files?.[0]; if(!file)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){setError('Choose JPG, PNG or WebP smaller than 5 MB.');return;}
  setError('');setUploadFile(file);setUploadPreview(URL.createObjectURL(file));
 }
 async function review(id:string,approve:boolean){
  if(!supabase||!isAdmin)return;
  setBusy(true);setError('');setNotice('');
  const {error}=await supabase.rpc('zaveq_review_application',{p_application:id,p_approve:approve});
  if(error)setError(error.message);else{setNotice(approve?'Store approved. Owner can now manage its catalogue.':'Application rejected.');await reload().catch(e=>setError(errorText(e)));}
  setBusy(false);
 }
 async function importCsv(e:ChangeEvent<HTMLInputElement>){
  const file=e.target.files?.[0];if(!file||!supabase||!selected)return;
  e.target.value='';setBusy(true);setError('');setNotice('');
  try{
   if(file.size>300000)throw Error('CSV must be under 300 KB.');
   const rows=parseCsv(await file.text());
   if(rows.length<2||rows.length>51)throw Error('CSV should have one header and 1–50 product rows.');
   const headers=rows[0].map(h=>h.trim().toLowerCase().replace(/^\ufeff/,''));
   const required=['name','category','price','size','color','stock'];
   if(required.some(h=>!headers.includes(h)))throw Error('Required columns: '+required.join(', '));
   let saved=0;const failures:string[]=[];
   for(const [i,row] of rows.slice(1).entries()){
    const get=(key:string)=>row[headers.indexOf(key)]?.trim()||'';
    const price=Number(get('price')),stock=Number(get('stock'));
    if(!get('name')||!['Women','Men','Shoes','Accessories'].includes(get('category'))||!get('size')||!get('color')||!Number.isFinite(price)||price<0||!Number.isInteger(stock)||stock<0){failures.push(`Row ${i+2}: invalid product data`);continue;}
    const {error}=await supabase.rpc('zaveq_save_product_variants',{
     p_store:selected,p_product:null,p_name:get('name'),p_category:get('category'),p_price:price,
     p_variants:[{size:get('size'),color:get('color'),sku:get('sku'),stock}],
     p_image:get('image')||'/products/blazer.svg',p_description:get('description'),p_active:false
    });if(error)failures.push(`Row ${i+2}: ${error.message}`);else saved++;
   }
   setNotice(`${saved} draft product(s) imported. ${failures.length} row(s) failed.`);
   if(failures.length)setError(failures.slice(0,5).join(' | '));
   await onCatalogueChanged();
  }catch(err){setError(errorText(err))}finally{setBusy(false)}
 }
 function changeVariant(index:number,patch:Partial<Variant>){setVariants(old=>old.map((v,i)=>i===index?{...v,...patch}:v))}
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!session||!selected)return;
  if(variants.some(v=>!v.size.trim()||!v.color.trim()||!Number.isSafeInteger(v.stock)||v.stock<0||v.stock>1000000)){
   setError('Each variant needs a size, colour and nonnegative whole-number stock quantity.');return;
  }
  const combinations=variants.map(v=>`${v.size.trim().toLowerCase()}|${v.color.trim().toLowerCase()}`);
  if(new Set(combinations).size!==combinations.length){setError('Duplicate size and colour combinations are not allowed.');return;}
  setBusy(true);setError('');setNotice('');
  try {
   let image=draft.image;
   if(uploadFile){
    const ext=uploadFile.type==='image/png'?'png':uploadFile.type==='image/webp'?'webp':'jpg';
    const key=`${selected}/${crypto.randomUUID()}.${ext}`;
    const uploaded=await supabase.storage.from('zaveq-product-images').upload(key,uploadFile,{contentType:uploadFile.type,upsert:false});
    if(uploaded.error)throw uploaded.error;
    image=supabase.storage.from('zaveq-product-images').getPublicUrl(key).data.publicUrl;
   }
   const {error:saveError}=await supabase.rpc('zaveq_save_product_variants',{
     p_store:selected,p_product:draft.id,p_name:draft.name.trim(),p_category:draft.category,
     p_price:Number(draft.price),p_variants:variants.map(v=>({size:v.size.trim(),color:v.color.trim(),sku:v.sku.trim(),stock:v.stock})),
     p_image:image,p_description:draft.description.trim(),p_active:draft.active
   });
   if(saveError)throw saveError;
   clear();setNotice('Product and size/colour inventory saved. Published items appear in the shop.');
   await onCatalogueChanged();
  }catch(err){setError(errorText(err)+' (If the image uploaded before a failed save, it may need manual cleanup in Storage.)')}
  finally{setBusy(false)}
 }
 async function edit(p:Listing){
  if(!supabase)return;
  setError('');setUploadFile(null);setUploadPreview(null);
  setDraft({id:p.id,name:p.name,category:p.category,price:String(p.price),image:p.image,description:p.description,active:p.active});
  const {data,error}=await supabase.rpc('zaveq_my_product_variants',{p_product:p.id});
  if(error){setError(error.message);return;}
  const rows=(data||[]) as Variant[];
  setVariants(rows.length?rows:[{size:p.sizes[0]||'One size',color:p.color||'Default',sku:'',stock:p.stock}]);
 }
 if(!supabase)return <div className="z-seller-workspace"><h2>Seller workspace</h2><p>Connect Supabase to enable seller management.</p></div>;
 if(!session)return <div className="z-seller-workspace"><h2>Sign in first</h2><p>Sign in with the account associated with your approved store.</p></div>;
 return <div className="z-seller-workspace">
  <p className="eyebrow">ZAVÉQ BUSINESS</p><h2>Seller workspace</h2><p>Manage products, photos, and stock for each size and colour. Only approved store owners and managers can save changes.</p>
  {isAdmin&&<div className="z-workspace-tabs"><button className={tab==='products'?'active':''} onClick={()=>setTab('products')}>My products</button><button className={tab==='applications'?'active':''} onClick={()=>setTab('applications')}>Applications ({applications.length})</button></div>}
  {stores.length>0&&<div className="z-workspace-tabs"><button className={tab==='products'?'active':''} onClick={()=>setTab('products')}>Products</button><button className={tab==='orders'?'active':''} onClick={()=>setTab('orders')}>Orders (demo)</button></div>}
  {error&&<p className="z-workspace-error" role="alert">{error}</p>}{notice&&<p className="z-workspace-success" role="status">{notice}</p>}
  {tab==='orders'&&selected?<SellerOrders storeId={selected}/>:tab==='applications'&&isAdmin?<>
   <p className="z-workspace-note">Only approve a business after independently verifying its identity and authorisation.</p>
   {applications.length===0?<p>No pending applications.</p>:applications.map(a=><article className="z-workspace-card" key={a.id}><strong>{a.name}</strong><small>{a.kind==='retail'?'Retail partnership':'Independent business'} · {a.city}</small><p>{a.description}</p><small>Applicant: {a.email}</small><div className="z-workspace-actions"><button disabled={busy} onClick={()=>void review(a.id,true)}>Approve verified business</button><button disabled={busy} className="subtle" onClick={()=>void review(a.id,false)}>Reject</button></div></article>)}
  </>:<>
   {stores.length===0?<p className="z-workspace-note">You don't manage an approved store yet. Apply using <b>Become a seller</b>, then await approval.</p>:<>
    <label className="z-workspace-label">Select store<select value={selected} onChange={e=>{setSelected(e.target.value);clear()}}>{stores.map(s=><option value={s.id} key={s.id}>{s.name} — {s.city}</option>)}</select></label>
    <details className="z-workspace-card"><summary>Bulk CSV import (draft products)</summary><p className="z-workspace-note">CSV header: name,category,price,size,color,stock,sku,image,description. One row creates one draft product. Maximum 50 rows per file. Review before publishing. Do not import confidential information.</p><input disabled={busy} type="file" accept=".csv,text/csv" onChange={e=>void importCsv(e)}/></details>
    <h3>My listings ({listings.length})</h3>
    {listings.length===0?<p>No listings yet.</p>:listings.map(p=><div className="z-workspace-listing" key={p.id}><img src={p.image} alt="" onError={e=>{e.currentTarget.onerror=null;e.currentTarget.src='/products/blazer.svg'}}/><div><strong>{p.name}</strong><small>{money(p.price)} · {p.stock} total units · {p.active?'Published':'Draft'}</small></div><button onClick={()=>void edit(p)}>Edit</button></div>)}
    <h3>{draft.id?'Edit product':'Add a product'}</h3>
    <form className="z-workspace-form" onSubmit={e=>void save(e)}>
     <label>Name<input required minLength={2} maxLength={180} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
     <label>Category<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}>{['Women','Men','Shoes','Accessories'].map(x=><option key={x}>{x}</option>)}</select></label>
     <label>Price (K)<input type="number" required min={0} max={10000000} step="0.01" value={draft.price} onChange={e=>setDraft({...draft,price:e.target.value})}/></label>
     <label>Product photo (JPG, PNG or WebP, max 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto}/></label>
     {(uploadPreview||draft.image)&&<img className="z-workspace-image-preview" src={uploadPreview||draft.image} alt="Product preview"/>}
     <label>Image URL (optional alternative to upload)<input maxLength={1000} value={draft.image} onChange={e=>setDraft({...draft,image:e.target.value})}/></label>
     <label>Description<textarea rows={3} maxLength={4000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
     <div className="z-workspace-variant-heading"><h3>Sizes, colours & stock</h3><button type="button" className="subtle" onClick={()=>setVariants(v=>v.length<50?[...v,{...starterVariant}]:v)}>+ Add variant</button></div>
     <p className="z-workspace-note">Each row is a real purchasable combination. Sold-out rows use stock 0. Stock totals are calculated automatically.</p>
     {variants.map((v,i)=><div className="z-workspace-variant-row" key={i}>
       <label>Size<input maxLength={40} required value={v.size} onChange={e=>changeVariant(i,{size:e.target.value})}/></label>
       <label>Colour<input maxLength={80} required value={v.color} onChange={e=>changeVariant(i,{color:e.target.value})}/></label>
       <label>Stock<input type="number" min={0} max={1000000} required step="1" value={v.stock} onChange={e=>changeVariant(i,{stock:e.target.valueAsNumber})}/></label>
       <label>SKU<input maxLength={80} value={v.sku} onChange={e=>changeVariant(i,{sku:e.target.value})}/></label>
       <button type="button" className="subtle" disabled={variants.length===1} onClick={()=>setVariants(old=>old.filter((_,j)=>j!==i))}>Remove</button>
     </div>)}
     <p><strong>Total stock: {variants.reduce((n,v)=>n+(Number.isFinite(v.stock)?v.stock:0),0)}</strong></p>
     <label className="z-workspace-check"><input type="checkbox" checked={draft.active} onChange={e=>setDraft({...draft,active:e.target.checked})}/>Publish this product</label>
     <div className="z-workspace-actions"><button disabled={busy} type="submit">{busy?'Saving…':draft.id?'Save changes':'Add product'}</button><button type="button" className="subtle" onClick={clear}>Clear form</button></div>
    </form>
   </>}
  </>}
 </div>;
}
