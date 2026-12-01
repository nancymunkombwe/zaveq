import { useMemo, useState } from 'react';
import { money, type Product } from './data';

type Props = { products: Product[]; imageFor: (p: Product) => string; onProduct: (p: Product) => void; onAdd: (p: Product, size: string) => boolean };
type Slot = 'main' | 'shoes' | 'accessory';
type Pick = { slot: Slot; item: Product; size: string };
const slots: { key: Slot; title: string; types: string[] }[] = [
  { key: 'main', title: 'The main piece', types: ['Women', 'Men'] },
  { key: 'shoes', title: 'Shoes', types: ['Shoes'] },
  { key: 'accessory', title: 'Finishing touch', types: ['Accessories'] },
];
export default function ZaveqFits({ products, imageFor, onProduct, onAdd }: Props) {
  const [budget, setBudget] = useState(1200);
  const [category, setCategory] = useState('Women');
  const [seller, setSeller] = useState('all');
  const [city, setCity] = useState('All cities');
  const [clothingSize, setClothingSize] = useState('Any size');
  const [shoeSize, setShoeSize] = useState('Any size');
  const [generation, setGeneration] = useState(0);
  const [locks, setLocks] = useState<Partial<Record<Slot, string>>>({});
  const [selected, setSelected] = useState<Partial<Record<Slot, string>>>({});
  const [feedback, setFeedback] = useState('');
  const cities = useMemo(() => [...new Set(products.map(p => p.stores.city))].sort(), [products]);
  const available = useMemo(() => products.filter(p => p.stock > 0 && Number.isFinite(p.price) && p.price >= 0 &&
    (seller === 'all' || p.stores.kind === seller) && (city === 'All cities' || p.stores.city === city)), [products, seller, city]);
  const optionsFor = (slot: Slot) => available.filter(p =>
    (slot === 'main' ? p.category === category : slots.find(s => s.key === slot)!.types.includes(p.category)) &&
    (slot === 'main' ? clothingSize === 'Any size' || p.sizes?.includes(clothingSize) :
      slot === 'shoes' ? shoeSize === 'Any size' || p.sizes?.includes(shoeSize) : true));
  const outfit = useMemo(() => {
    const chosen: Pick[] = [];
    let remaining = budget;
    for (const slot of slots) {
      const pool = optionsFor(slot.key).filter(p => !chosen.some(c => c.item.id === p.id));
      const locked = pool.find(p => p.id === locks[slot.key]);
      const requested = pool.find(p => p.id === selected[slot.key]);
      // Deterministic variety; products over the remaining budget are excluded.
      const sorted = [...pool].sort((a,b) => a.price - b.price || a.id.localeCompare(b.id));
      const affordable = sorted.filter(p => p.price <= remaining);
      const first = locked && locked.price <= remaining ? locked : requested && requested.price <= remaining ? requested :
        affordable.length ? affordable[generation % affordable.length] : undefined;
      if (first) {
        const size = slot.key === 'main' && clothingSize !== 'Any size' ? clothingSize :
          slot.key === 'shoes' && shoeSize !== 'Any size' ? shoeSize : first.sizes?.[0] || '';
        chosen.push({slot:slot.key,item:first,size});
        remaining -= first.price;
      }
    }
    return chosen;
  }, [available, budget, category, clothingSize, shoeSize, generation, locks, selected]);
  const total = outfit.reduce((n,p) => n + p.item.price, 0);
  const complete = outfit.length === slots.length;
  function swap(slot: Slot) {
    const choices = optionsFor(slot);
    const active = outfit.find(p => p.slot === slot)?.item.id;
    const next = choices.find(p => p.id !== active && p.price <= budget - (total - (outfit.find(x => x.slot === slot)?.item.price || 0)));
    if (!next) { setFeedback('No alternative in stock within this budget and filters.'); return; }
    setSelected(v => ({...v,[slot]:next.id}));
    setFeedback('');
  }
  function addLook() {
    if (!complete) { setFeedback('This is only a partial look. Try more budget or broader filters.'); return; }
    let success = 0;
    for (const p of outfit) if (p.size && onAdd(p.item,p.size)) success++;
    setFeedback(`${success} of ${outfit.length} items added to your bag. Confirm sizes and stock at checkout.`);
  }
  function resetSelection() { setSelected({}); setLocks({}); setFeedback(''); setGeneration(g => g+1); }
  return <section className="z-fits" id="outfit" aria-labelledby="z-fits-title">
    <div className="z-fits-heading">
      <div><span className="z-eyebrow">INTRODUCING ZAVÉQ FITS</span><h2 id="z-fits-title">A whole look, <em>your way.</em></h2><p>Create an outfit using products that are listed as available from ZAVÉQ sellers.</p></div>
      <span className="z-fits-mark">ZV.</span>
    </div>
    <div className="z-fits-filters">
      <label>Shop for<select value={category} onChange={e=>{setCategory(e.target.value);resetSelection()}}><option>Women</option><option>Men</option></select></label>
      <label>Stores<select value={seller} onChange={e=>{setSeller(e.target.value);resetSelection()}}><option value="all">All stores</option><option value="local">Shop local</option><option value="retail">Retail collections</option></select></label>
      <label>Seller location<select value={city} onChange={e=>{setCity(e.target.value);resetSelection()}}><option>All cities</option>{cities.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Clothing size<select value={clothingSize} onChange={e=>{setClothingSize(e.target.value);resetSelection()}}>{['Any size','S','M','L','XL','26','28','30','32'].map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Shoe size<select value={shoeSize} onChange={e=>{setShoeSize(e.target.value);resetSelection()}}>{['Any size','36','37','38','39','40','41','42'].map(s=><option key={s}>{s}</option>)}</select></label>
      <label className="z-fits-budget">Budget <strong>{money(budget)}</strong><input type="range" min="300" max="3000" step="50" value={budget} onChange={e=>{setBudget(Number(e.target.value));setFeedback('')}}/></label>
    </div>
    <div className="z-fits-results-head"><div><strong>Your curated look</strong><p>{complete?'3 pieces selected from available listings':'Partial look — more suitable stock needed'}</p></div><button type="button" onClick={resetSelection}>↻ Generate another</button></div>
    <div className="z-fits-grid">{slots.map(slot=>{
      const found=outfit.find(p=>p.slot===slot.key);
      return <article className="z-fits-card" key={slot.key}><div className="z-fits-card-image">{found?<button type="button" onClick={()=>onProduct(found.item)}><img src={imageFor(found.item)} alt={found.item.name} loading="lazy"/></button>:<div className="z-fits-empty">No matching item</div>}</div>
      <div className="z-fits-card-body"><span>{slot.title}</span>{found?<><strong>{found.item.name}</strong><p>{found.item.stores.name} · {found.item.stores.city}</p><b>{money(found.item.price)}</b><small>Selected size: {found.size || 'Unavailable'}</small><div className="z-fits-card-actions"><button type="button" onClick={()=>swap(slot.key)} disabled={!!locks[slot.key]}>Swap</button><button type="button" aria-pressed={!!locks[slot.key]} onClick={()=>setLocks(x=>({...x,[slot.key]:x[slot.key]?undefined:found.item.id}))}>{locks[slot.key]?'Unlock':'Keep'}</button></div></>:<p>Increase budget or broaden your filters.</p>}</div></article>})}</div>
    <div className="z-fits-footer"><div><span>Outfit subtotal</span><strong>{money(total)}</strong><small>{money(budget-total)} left before delivery · Delivery costs not included</small></div><button type="button" className="z-fits-add" onClick={addLook} disabled={!complete}>Add complete look to bag ↗</button></div>
    {feedback&&<p role="status" className="z-fits-feedback">{feedback}</p>}
    <p className="z-fits-note">First release: rule-based combinations, not AI styling. Stock shown is product-level only. Size-specific stock, live reservations and delivery eligibility require future database improvements.</p>
  </section>;
}
