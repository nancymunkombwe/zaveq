type Status='placed'|'accepted'|'packing'|'ready'|'dispatched'|'delivered'|'cancelled';
const labels: {status:Status;label:string}[]=[
 {status:'placed',label:'Placed'}, {status:'accepted',label:'Accepted'},
 {status:'packing',label:'Packing'}, {status:'ready',label:'Ready'},
 {status:'dispatched',label:'Dispatched'}, {status:'delivered',label:'Delivered'}
];
export default function OrderJourney({status}:{status:string}){
 const index=labels.findIndex(s=>s.status===status);
 if(status==='cancelled')return <p className="z-journey-cancelled" role="status">Order cancelled · demo only. Inventory must be reconciled manually.</p>;
 return <ol className="z-journey" aria-label="Simulated fulfilment progress">
  {labels.map((s,i)=><li key={s.status} className={i<=index?'z-journey-done':''} aria-current={i===index?'step':undefined}>
   <span aria-hidden="true">{i<=index?'✓':i+1}</span><small>{s.label}</small>
  </li>)}
 </ol>;
}
