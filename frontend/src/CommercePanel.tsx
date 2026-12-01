import {useEffect,useMemo,useRef,useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import type {Product} from './data';
import {money} from './data';
import {supabase} from './supabase';
import OrderJourney from './OrderJourney';
import {eligible,type Provider} from './delivery';

type BagItem={product:Product;size:string;qty:number};
type Address={id:string;label:string;recipient:string;phone:string;city:string;area:string;landmark:string};
type Variant={id:string;product_id:string;size:string;color:string;stock:number};
type Order={id:string;created_at:string;total:number;payment_status:string;shipments:{id:string;store:string;status:string;provider:string;items:{name:string;size:string;color:string;qty:number}[]}[]};
const blank={label:'Home',recipient:'',phone:'',city:'Lusaka',area:'',landmark:''};

export function CommercePanel({mode,session,bag,providers,onCompleted}:{mode:'checkout'|'orders';session:Session|null;bag:BagItem[];providers:Provider[];onCompleted:()=>void}){
 const [addresses,setAddresses]=useState<Address[]>([]),[addressId,setAddressId]=useState(''),[draft,setDraft]=useState(blank);
 const [variants,setVariants]=useState<Variant[]>([]),[picked,setPicked]=useState<Record<number,string>>({}),[delivery,setDelivery]=useState<Record<string,string>>({});
 const [orders,setOrders]=useState<Order[]>([]),[refreshing,setRefreshing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
 const requestId=useRef<string|null>(null);
 const requestBag=useRef<string>('');
 const grouped=useMemo(()=>Array.from(new Map(bag.map(b=>[b.product.store_id,b.product.stores])).values()),[bag]);
 const selected=addresses.find(a=>a.id===addressId);
 const sum=bag.reduce((n,b)=>n+b.product.price*b.qty,0);
 const fee=grouped.reduce((n,s)=>n+(providers.find(x=>x.id===delivery[s.id])?.fee||0),0);
 useEffect(()=>{
  if(!supabase||!session)return;let alive=true;
  async function load(){
   const [a,o]=await Promise.all([supabase!.from('customer_addresses').select('*').order('created_at',{ascending:false}),supabase!.rpc('zaveq_my_demo_orders')]);
   if(!alive)return;
   if(a.error)setError(a.error.message);else{setAddresses(a.data||[]);setAddressId(old=>old||(a.data?.[0]?.id||''));}
   if(o.error)setError(o.error.message);else setOrders((o.data||[]) as Order[]);
  }void load();return()=>{alive=false};
 },[session]);
 useEffect(()=>{
  if(!supabase||!session||!bag.length)return;
  let alive=true;const ids=[...new Set(bag.map(b=>b.product.id))];
  void supabase.from('product_variants').select('id,product_id,size,color,stock').in('product_id',ids).then(({data,error})=>{
   if(!alive)return;if(error)setError(error.message);else setVariants((data||[]) as Variant[]);
  });return()=>{alive=false};
 },[session,bag.length,bag.map(b=>b.product.id).join('|')]);
 async function refreshOrders(){
  if(!supabase||!session)return;setRefreshing(true);setError('');
  try{const {data,error}=await supabase.rpc('zaveq_my_demo_orders');if(error)throw error;setOrders((data||[]) as Order[])}
  catch(e){setError(e instanceof Error?e.message:'Could not reload orders')}finally{setRefreshing(false)}
 }
 async function saveAddress(e:React.FormEvent){
  e.preventDefault();if(!session||!supabase)return;setBusy(true);setError('');
  try{const {data,error}=await supabase.from('customer_addresses').insert({...draft,user_id:session.user.id}).select('*').single();
   if(error)throw error;setAddresses(old=>[data,...old]);setAddressId(data.id);setDraft(blank);setSuccess('Address saved.');}
  catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const chosenVariants=bag.map((b,i)=>{
  const options=variants.filter(v=>v.product_id===b.product.id&&v.size.toLowerCase()===b.size.toLowerCase());
  return options.find(v=>v.id===picked[i])||options.find(v=>v.stock>=b.qty)||options[0];
 });
 async function place(){
  if(!session||!supabase)return;setBusy(true);setError('');setSuccess('');
  try{
   if(!selected)throw Error('Choose a saved address.');
   if(!bag.length)throw Error('Your bag is empty.');
   if(chosenVariants.some((v,i)=>!v||v.stock<bag[i].qty))throw Error('An item is not available in your selected size and quantity. Ask the seller to configure its stock variants.');
   if(grouped.some(s=>!delivery[s.id]))throw Error('Choose a delivery method for each store.');
   const orderLines=bag.map((b,i)=>({variant_id:chosenVariants[i].id,qty:b.qty}));
   const checkoutFingerprint=JSON.stringify({addressId,orderLines,delivery});
   if(requestBag.current!==checkoutFingerprint || !requestId.current){
    requestId.current=crypto.randomUUID();requestBag.current=checkoutFingerprint;
   }
   const {data,error}=await supabase.rpc('zaveq_place_demo_order',{
    p_address:addressId,p_items:orderLines,p_delivery:delivery,p_request:requestId.current
   });if(error)throw error;
   requestId.current=null;requestBag.current='';
   setSuccess(`Demo order ${String(data).slice(0,8)} created. No payment was taken.`);
   onCompleted();
   const r=await supabase.rpc('zaveq_my_demo_orders');if(!r.error)setOrders((r.data||[]) as Order[]);
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 if(!supabase)return <div><h2>Commerce demo</h2><p>Connect the dedicated ZAVÉQ Supabase project to use cloud checkout.</p></div>;
 if(!session)return <div><h2>Your ZAVÉQ account</h2><p>Please sign in to save addresses and view cloud orders.</p></div>;
 return <div className="z-commerce-panel">
  <p className="eyebrow">ZAVÉQ COMMERCE · DEVELOPMENT MODE</p><h2>{mode==='checkout'?'Secure demo checkout':'Your cloud orders'}</h2>
  <p className="notice">TEST TRANSACTIONS ONLY. No payment, courier booking, live driver tracking, real fulfilment or refunds occur here.</p>
  {error&&<p role="alert" className="z-workspace-error">{error}</p>}{success&&<p role="status" className="z-workspace-success">{success}</p>}
  {mode==='orders'?<><button className="secondary" type="button" disabled={refreshing} onClick={()=>void refreshOrders()}>{refreshing?'Refreshing…':'↻ Refresh order status'}</button>{orders.length===0?<p>No cloud orders yet.</p>:orders.map(o=><article key={o.id} className="z-workspace-card">
   <strong>Order {o.id.slice(0,8).toUpperCase()}</strong><small>{new Date(o.created_at).toLocaleString()} · {o.payment_status}</small>
   {(o.shipments||[]).map(s=><div key={s.id} className="z-order-shipment"><b>{s.store}</b><small>{s.provider} · {s.status}</small><OrderJourney status={s.status}/>{s.items.map((x,i)=><p key={i}>{x.qty} × {x.name} — {x.size} / {x.color}</p>)}</div>)}
   <strong>{money(o.total)}</strong></article>)}</>:<>
  <h3>1. Delivery address</h3>
  {addresses.length>0&&<label>Saved addresses<select value={addressId} onChange={e=>{setAddressId(e.target.value);setDelivery({})}}>{addresses.map(a=><option key={a.id} value={a.id}>{a.label} · {a.city}, {a.area}</option>)}</select></label>}
  <details><summary>Add a new delivery address</summary><form className="z-workspace-form" onSubmit={saveAddress}>
   {([['label','Address name'],['recipient','Recipient name'],['phone','Phone number'],['city','City'],['area','Neighbourhood / area'],['landmark','Landmark (optional)']] as const).map(([key,label])=><label key={key}>{label}<input required={key!=='landmark'} value={draft[key]} onChange={e=>setDraft(v=>({...v,[key]:e.target.value}))}/></label>)}
   <button disabled={busy} className="primary">Save address</button></form></details>
  <h3>2. Confirm exact product variants</h3>
  {!bag.length?<p>Your bag is empty.</p>:bag.map((b,i)=>{
   const options=variants.filter(v=>v.product_id===b.product.id&&v.size.toLowerCase()===b.size.toLowerCase());
   return <div key={`${b.product.id}-${b.size}-${i}`} className="z-workspace-card"><b>{b.qty} × {b.product.name}</b><small>{b.size} · {money(b.product.price*b.qty)}</small>
    {options.length?<label>Colour / available stock<select value={chosenVariants[i]?.id||''} onChange={e=>setPicked(old=>({...old,[i]:e.target.value}))}>{options.map(v=><option key={v.id} value={v.id} disabled={v.stock<b.qty}>{v.color} · {v.stock} available</option>)}</select></label>:<p className="z-workspace-error">No stock variant for this size. Seller must add one before checkout.</p>}</div>})}
  <h3>3. Delivery & collection</h3>
  {grouped.map(s=><label key={s.id}>{s.name} · dispatch from {s.city}<select value={delivery[s.id]||''} onChange={e=>setDelivery(d=>({...d,[s.id]:e.target.value}))}>
   <option value="">Select provider</option>{providers.filter(p=>p.enabled&&selected&&eligible(p,s.city,selected.city)).map(p=><option key={p.id} value={p.id}>{p.name} — {money(p.fee)} · {p.eta}</option>)}
  </select></label>)}
  <div className="total">Items <b>{money(sum)}</b></div><div className="total">Delivery <b>{money(fee)}</b></div>
  <div className="total">Estimated demo total <b>{money(sum+fee)}</b></div>
  <button className="primary" disabled={busy||!addressId||!bag.length} onClick={()=>void place()}>{busy?'Validating…':'Place simulated order'}</button>
  </>}
 </div>
}
