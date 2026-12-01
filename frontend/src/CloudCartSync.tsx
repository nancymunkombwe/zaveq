import {useEffect,useRef,useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import {supabase} from './supabase';
import type {Product} from './data';
type BagItem={product:Product;size:string;qty:number};
export default function CloudCartSync({session,products,bag,setBag}:{session:Session|null;products:Product[];bag:BagItem[];setBag:(fn:(old:BagItem[])=>BagItem[])=>void}){
 const [ready,setReady]=useState('');const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>{
  if(!supabase||!session||!products.length){setReady('');return;}
  let alive=true;const uid=session.user.id;setReady('');
  void supabase.from('customer_carts').select('items').eq('user_id',uid).maybeSingle().then(({data,error})=>{
   if(!alive)return;
   if(error){console.warn('Could not load cloud cart:',error.message);return;}
   const cloud=Array.isArray(data?.items)?data.items:[];
   if(cloud.length){const mapped:BagItem[]=cloud.flatMap((x:{product_id:string;size:string;qty:number})=>{
    const p=products.find(y=>y.id===x.product_id);
    return p&&x.qty>0&&x.qty<=50?[{product:p,size:x.size,qty:x.qty}]:[];
   });
   setBag(local=>{const merged=[...local];for(const entry of mapped){const i=merged.findIndex(b=>b.product.id===entry.product.id&&b.size===entry.size);
    if(i<0)merged.push(entry);}return merged;});}
   setReady(uid);
  });return()=>{alive=false};
 },[session?.user.id,products.length]);
 useEffect(()=>{
  if(!supabase||!session||ready!==session.user.id)return;
  if(timer.current)clearTimeout(timer.current);
  const uid=session.user.id;const items=bag.map(b=>({product_id:b.product.id,size:b.size,qty:b.qty}));
  timer.current=setTimeout(()=>{void supabase!.from('customer_carts').upsert({user_id:uid,items,updated_at:new Date().toISOString()}).then(({error})=>{if(error)console.warn('Could not save cloud cart:',error.message)})},500);
  return()=>{if(timer.current)clearTimeout(timer.current)};
 },[bag,ready,session?.user.id]);
 return null;
}
