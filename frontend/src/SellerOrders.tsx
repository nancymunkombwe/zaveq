import {useEffect,useState} from 'react';
import {supabase} from './supabase';
type Shipment={shipment_id:string;order_id:string;created_at:string;status:string;provider:string;destination:string;items:{name:string;size:string;color:string;qty:number}[]};
export default function SellerOrders({storeId}:{storeId:string}){
 const [orders,setOrders]=useState<Shipment[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function load(){if(!supabase)return;const {data,error}=await supabase.rpc('zaveq_seller_orders',{p_store:storeId});if(error)setMessage(error.message);else setOrders((data||[]) as Shipment[])}
 useEffect(()=>{void load()},[storeId]);
 async function advance(sh:Shipment,next:string){if(!supabase)return;setBusy(true);setMessage('');const {error}=await supabase.rpc('zaveq_set_shipment_status',{p_shipment:sh.shipment_id,p_status:next});if(error)setMessage(error.message);else await load();setBusy(false)}
 const transitions:Record<string,string[]>={placed:['accepted','cancelled'],accepted:['packing','cancelled'],packing:['ready','cancelled'],ready:['dispatched'],dispatched:['delivered']};
 return <section className="z-seller-orders"><h3>Store orders (DEMO)</h3><p className="z-workspace-note">No payments have been collected. Shipment updates are simulations, not courier bookings. Cancelled demo orders require manual inventory reconciliation.</p>
 {message&&<p role="alert">{message}</p>}{orders.length===0?<p>No simulated orders for this store yet.</p>:orders.map(sh=><article key={sh.shipment_id} className="z-workspace-card">
  <strong>Order {sh.order_id.slice(0,8)}</strong><small>{new Date(sh.created_at).toLocaleString()} · {sh.destination}</small><p>Delivery: {sh.provider} · Status: <b>{sh.status}</b></p>
  {sh.items.map((x,i)=><p key={i}>{x.qty} × {x.name} ({x.size}, {x.color})</p>)}
  <div className="z-workspace-actions">{(transitions[sh.status]||[]).map(next=><button key={next} disabled={busy} onClick={()=>void advance(sh,next)}>{next==='cancelled'?'Cancel (demo)':`Mark ${next}`}</button>)}</div>
 </article>)}
 </section>
}
