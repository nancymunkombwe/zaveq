import {useEffect,useState} from 'react';
import {supabase} from './supabase';
import {money} from './data';
type Stats={customers:number;stores:number;pending_applications:number;published_products:number;demo_orders:number;demo_order_value:number};
export default function AdminOverview(){const [stats,setStats]=useState<Stats|null>(null),[error,setError]=useState('');
 useEffect(()=>{if(!supabase)return;void supabase.rpc('zaveq_admin_overview').then(({data,error})=>{if(error)setError(error.message);else setStats(data as Stats)})},[]);
 return <section className="z-admin-overview"><h2>ZAVÉQ Control — Overview</h2><p>Platform metrics (demo orders are not real revenue).</p>
 {error&&<p role="alert">{error}</p>}{stats&&<div className="z-admin-metrics">{([['Customer accounts',stats.customers],['Stores',stats.stores],['Pending applications',stats.pending_applications],['Published listings',stats.published_products],['Demo orders',stats.demo_orders],['Demo order value',money(stats.demo_order_value)]] as const).map(([name,val])=><div className="z-workspace-card" key={name}><small>{name}</small><h3>{val}</h3></div>)}</div>}
 <p className="z-workspace-note">Approve and manage sellers through Seller workspace → Applications. Courier pricing is managed under Delivery Control. This is a foundation, not a full production admin console.</p></section>
}
