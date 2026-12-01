import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { money } from './data';

type Store = {id:string;name:string;city:string;kind:string;status:string};
type Application = {id:string;name:string;city:string;kind:string;description:string;email:string;created_at:string};
type Listing = {id:string;store_id:string;name:string;category:string;price:number;stock:number;sizes:string[];color:string;image:string;description:string;active:boolean};
type Draft = {id:string|null;name:string;category:string;price:string;stock:string;sizes:string;color:string;image:string;description:string;active:boolean};
const blank:Draft={id:null,name:'',category:'Women',price:'',stock:'0',sizes:'S, M, L',color:'',image:'/products/blazer.svg',description:'',active:false};
function errorText(error:unknown){return error instanceof Error?error.message:String(error)}

export default function SellerWorkspace({session,isAdmin,onCatalogueChanged}:{session:Session|null;isAdmin:boolean;onCatalogueChanged:()=>Promise<void>}){
 const [stores,setStores]=useState<Store[]>([]),[selected,setSelected]=useState(''),[listings,setListings]=useState<Listing[]>([]),[applications,setApplications]=useState<Application[]>([]);
 const [draft,setDraft]=useState<Draft>(blank),[tab,setTab]=useState<'products'|'applications'>('products'),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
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
 async function review(id:string,approve:boolean){
  if(!supabase||!isAdmin)return;
  setBusy(true);setError('');setNotice('');
  const {error}=await supabase.rpc('zaveq_review_application',{p_application:id,p_approve:approve});
  if(error)setError(error.message);else{setNotice(approve?'Store approved. Owner can now manage its catalogue.':'Application rejected.');await reload().catch(e=>setError(errorText(e)));}
  setBusy(false);
 }
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!session||!selected)return;
  setBusy(true);setError('');setNotice('');
  const sizes=draft.sizes.split(',').map(x=>x.trim()).filter(Boolean);
  const payload={p_store:selected,p_product:draft.id,p_name:draft.name.trim(),p_category:draft.category,p_price:Number(draft.price),p_stock:Number(draft.stock),p_sizes:sizes,p_color:draft.color.trim(),p_image:draft.image.trim(),p_description:draft.description.trim(),p_active:draft.active};
  const {error}=await supabase.rpc('zaveq_save_product',payload);
  if(error)setError(error.message);else{
   setDraft(blank);setNotice('Product saved. Published listings appear in the marketplace.');
   try{await onCatalogueChanged()}catch(e){setError(errorText(e))}
  }
  setBusy(false);
 }
 function edit(p:Listing){setDraft({id:p.id,name:p.name,category:p.category,price:String(p.price),stock:String(p.stock),sizes:p.sizes.join(', '),color:p.color,image:p.image,description:p.description,active:p.active});}
 if(!supabase)return <div className="z-seller-workspace"><h2>Seller workspace</h2><p>Connect Supabase to enable live, permission-controlled seller management.</p></div>;
 if(!session)return <div className="z-seller-workspace"><h2>Sign in first</h2><p>Sign in with the account associated with your approved ZAVÉQ store.</p></div>;
 return <div className="z-seller-workspace">
  <p className="eyebrow">ZAVÉQ BUSINESS</p><h2>Seller workspace</h2><p>Manage your store's listings. Product changes are protected by server-side permissions.</p>
  {isAdmin&&<div className="z-workspace-tabs"><button className={tab==='products'?'active':''} onClick={()=>setTab('products')}>My products</button><button className={tab==='applications'?'active':''} onClick={()=>setTab('applications')}>Applications ({applications.length})</button></div>}
  {error&&<p className="z-workspace-error" role="alert">{error}</p>}{notice&&<p className="z-workspace-success" role="status">{notice}</p>}
  {tab==='applications'&&isAdmin?<>
   <p className="z-workspace-note">Approve only businesses whose identity and right to represent the retailer you've independently verified.</p>
   {applications.length===0?<p>No pending applications.</p>:applications.map(a=><article className="z-workspace-card" key={a.id}><strong>{a.name}</strong><small>{a.kind==='retail'?'Retail partnership':'Independent business'} · {a.city}</small><p>{a.description}</p><small>Applicant: {a.email}</small><div className="z-workspace-actions"><button disabled={busy} onClick={()=>void review(a.id,true)}>Approve verified business</button><button disabled={busy} className="subtle" onClick={()=>void review(a.id,false)}>Reject</button></div></article>)}
  </>:<>
   {stores.length===0?<p className="z-workspace-note">You don't manage an approved store yet. Apply using <b>Become a seller</b>, then await approval from ZAVÉQ Control.</p>:<>
    <label className="z-workspace-label">Select store<select value={selected} onChange={e=>{setSelected(e.target.value);setDraft(blank)}}>{stores.map(s=><option value={s.id} key={s.id}>{s.name} — {s.city}</option>)}</select></label>
    <h3>My listings ({listings.length})</h3>
    {listings.length===0?<p>No listings yet. Add your first product below.</p>:listings.map(p=><div className="z-workspace-listing" key={p.id}><img src={p.image} alt="" onError={e=>{e.currentTarget.onerror=null;e.currentTarget.src='/products/blazer.svg'}}/><div><strong>{p.name}</strong><small>{money(p.price)} · {p.stock} units · {p.active?'Published':'Draft'}</small></div><button onClick={()=>edit(p)}>Edit</button></div>)}
    <h3>{draft.id?'Edit product':'Add a product'}</h3>
    <form className="z-workspace-form" onSubmit={e=>void save(e)}>
     <label>Name<input required minLength={2} maxLength={180} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
     <label>Category<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}>{['Women','Men','Shoes','Accessories'].map(x=><option key={x}>{x}</option>)}</select></label>
     <div className="z-workspace-row"><label>Price (K)<input type="number" required min={0} max={10000000} step="0.01" value={draft.price} onChange={e=>setDraft({...draft,price:e.target.value})}/></label><label>Stock units<input type="number" min={0} max={1000000} required step="1" value={draft.stock} onChange={e=>setDraft({...draft,stock:e.target.value})}/></label></div>
     <label>Sizes (comma separated)<input value={draft.sizes} required onChange={e=>setDraft({...draft,sizes:e.target.value})}/></label>
     <label>Colour<input maxLength={80} value={draft.color} onChange={e=>setDraft({...draft,color:e.target.value})}/></label>
     <label>Image URL (HTTPS or /products/ path)<input required value={draft.image} onChange={e=>setDraft({...draft,image:e.target.value})}/></label>
     <label>Description<textarea rows={3} maxLength={4000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
     <label className="z-workspace-check"><input type="checkbox" checked={draft.active} onChange={e=>setDraft({...draft,active:e.target.checked})}/>Publish this product</label>
     <div className="z-workspace-actions"><button disabled={busy} type="submit">{busy?'Saving…':draft.id?'Save changes':'Add product'}</button><button type="button" className="subtle" onClick={()=>setDraft(blank)}>Clear form</button></div>
    </form>
   </>}
  </>}
 </div>;
}
