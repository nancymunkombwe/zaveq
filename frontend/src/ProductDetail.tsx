import React, {useEffect, useMemo, useState} from 'react';
import {money, type Product} from './data';
import {eligible, type Provider} from './delivery';

type ExtendedProduct = Product & {gallery_images?: string[] | null};
type Props = {
  product: Product;
  allProducts: Product[];
  providers: Provider[];
  imageFor: (product: Product) => string;
  saved: boolean;
  onToggleSave: (id: string) => void;
  onClose: () => void;
  onProduct: (product: Product) => void;
  onAdd: (product: Product, size: string, quantity: number) => void;
  onBuy: (product: Product, size: string, quantity: number) => void;
};

export default function ProductDetail({product, allProducts, providers, imageFor, saved, onToggleSave, onClose, onProduct, onAdd, onBuy}: Props) {
  const [size, setSize] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [destination, setDestination] = useState('');
  const [section, setSection] = useState<'description'|'delivery'|'reviews'>('description');
  const [showSizePrompt, setShowSizePrompt] = useState(false);
  const gallery = useMemo(() => {
    const additional = (product as ExtendedProduct).gallery_images;
    return Array.from(new Set([imageFor(product), ...(Array.isArray(additional) ? additional.filter((url): url is string => typeof url === 'string' && url.trim().length > 0) : [])]));
  }, [product, imageFor]);
  const related = useMemo(() => allProducts.filter(p => p.id !== product.id && (p.category === product.category || p.stores.id === product.stores.id)).slice(0, 4), [allProducts, product]);
  const matchingDelivery = providers.filter(p => eligible(p, product.stores.city, destination));
  const canAdd = product.stock > 0 && !!size && quantity > 0 && quantity <= product.stock;
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  useEffect(() => {
    setSize(''); setQuantity(1); setPhotoIndex(0); setShowSizePrompt(false); setSection('description');
  }, [product.id]);
  const act = (buy: boolean) => {
    if (!canAdd) { setShowSizePrompt(true); return; }
    (buy ? onBuy : onAdd)(product, size, quantity);
  };
  const imgFallback = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const target = e.currentTarget;
    target.onerror = null;
    target.src = product.image || '/products/blazer.svg';
  };
  return <div className="z-pdp-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="z-pdp" role="dialog" aria-modal="true" aria-labelledby="z-product-title">
      <div className="z-pdp-top"><span>HOME / {product.category.toUpperCase()} / {product.name.toUpperCase()}</span><button onClick={onClose} aria-label="Close product details">✕</button></div>
      <div className="z-pdp-main">
        <div className="z-pdp-gallery">
          <div className="z-pdp-stage">
            <img src={gallery[photoIndex] ?? imageFor(product)} alt={`${product.name} — image ${photoIndex + 1}`} onError={imgFallback} />
            <span>{product.stores.kind === 'local' ? 'SHOP LOCAL' : 'RETAIL COLLECTION'}</span>
            {gallery.length > 1 && <div className="z-pdp-gallery-arrows"><button onClick={() => setPhotoIndex(i => (i + gallery.length - 1) % gallery.length)} aria-label="Previous image">‹</button><button onClick={() => setPhotoIndex(i => (i + 1) % gallery.length)} aria-label="Next image">›</button></div>}
          </div>
          <div className="z-pdp-thumbs">{gallery.map((src, i) => <button key={src} className={photoIndex === i ? 'active' : ''} aria-label={`Show product image ${i + 1}`} aria-pressed={photoIndex === i} onClick={() => setPhotoIndex(i)}><img src={src} alt="" onError={imgFallback} /></button>)}{gallery.length === 1 && <small>One image supplied for this listing. Additional images will appear here when added by the seller.</small>}</div>
        </div>
        <div className="z-pdp-info">
          <p className="z-pdp-overline">{product.stores.kind === 'local' ? 'INDEPENDENT SELLER' : 'RETAIL COLLECTION'} · {product.stores.city}</p>
          <h2 id="z-product-title">{product.name}</h2>
          <div className="z-pdp-price">{money(product.price)} <span>Prices in ZMW</span></div>
          <p className="z-pdp-description">{product.description}</p>
          <div className="z-pdp-seller"><div className="z-pdp-seller-mark">{product.stores.name.substring(0, 1)}</div><div><strong>Sold by {product.stores.name}</strong><small>{product.stores.city} · {product.stores.kind === 'local' ? 'Independent business' : 'Retail listing'}</small></div></div>
          <div className="z-pdp-option"><div className="z-pdp-option-head"><strong>Colour</strong><span>{product.color || 'Not specified'}</span></div><div className="z-pdp-colour"><span className="z-pdp-swatch" aria-hidden="true" />{product.color || 'Default colour'} <small>Other colours are not listed</small></div></div>
          <div className="z-pdp-option"><div className="z-pdp-option-head"><strong>Choose size</strong><span>Check seller sizing before ordering</span></div><div className="z-pdp-sizes">{product.sizes?.length ? product.sizes.map(s => <button aria-pressed={size === s} className={size === s ? 'active' : ''} key={s} onClick={() => { setSize(s); setShowSizePrompt(false); }}>{s}</button>) : <span>Seller has not provided sizes</span>}</div>{showSizePrompt && !size && <p className="z-pdp-validation" role="alert">Select a size to continue.</p>}</div>
          <div className="z-pdp-stock">{product.stock > 0 ? <><span className="z-stock-dot" /> {product.stock} item(s) listed across all sizes — per-size stock not yet verified</> : 'Currently unavailable'}</div>
          <div className="z-pdp-buyrow"><div className="z-pdp-stepper"><button disabled={quantity <= 1} onClick={() => setQuantity(n => Math.max(1, n - 1))} aria-label="Decrease quantity">−</button><span aria-label="Quantity">{quantity}</span><button disabled={quantity >= product.stock} onClick={() => setQuantity(n => Math.min(product.stock, n + 1))} aria-label="Increase quantity">+</button></div><button className="z-pdp-add" disabled={product.stock <= 0 || !product.sizes?.length} onClick={() => act(false)}>ADD TO BAG ↗</button></div>
          <div className="z-pdp-secondary-actions"><button onClick={() => act(true)} disabled={product.stock <= 0 || !product.sizes?.length}>Buy now</button><button aria-pressed={saved} onClick={() => onToggleSave(product.id)}>{saved ? '♥ Saved' : '♡ Save to wishlist'}</button></div>
          <div className="z-pdp-delivery-box"><div className="z-pdp-delivery-title"><strong>DELIVERY & COLLECTION</strong><span>Check your city</span></div><label>Destination city<input value={destination} onChange={e => setDestination(e.target.value)} placeholder="e.g. Lusaka" /></label><div className="z-pdp-shipping-options">{matchingDelivery.length ? matchingDelivery.map(p => <div key={p.id}><span>{p.name}<small>{p.eta} · {p.scope === 'pickup' ? 'Store collection (subject to confirmation)' : 'Estimated only'}</small></span><strong>{p.scope === 'pickup' ? 'FREE' : money(p.fee)}</strong></div>) : <p>Enter your city to see configured delivery methods, or check collection options at checkout.</p>}</div><small>Options and estimates are indicative. No real courier booking or verified stock reservation occurs in this demo.</small></div>
        </div>
      </div>
      <div className="z-pdp-lower"><div className="z-pdp-tabs"><button className={section === 'description' ? 'active' : ''} onClick={() => setSection('description')}>Details</button><button className={section === 'delivery' ? 'active' : ''} onClick={() => setSection('delivery')}>Delivery & returns</button><button className={section === 'reviews' ? 'active' : ''} onClick={() => setSection('reviews')}>Reviews</button></div>{section === 'description' && <p>{product.description} Colour: {product.color}. Listed by {product.stores.name}, {product.stores.city}. Exact materials, measurements and care instructions should be provided by the seller.</p>}{section === 'delivery' && <p>Delivery availability depends on your city, the seller's dispatch location and the enabled courier. Delivery fees are calculated for each store at checkout. Returns and refunds are not operational in this prototype.</p>}{section === 'reviews' && <div className="z-pdp-no-reviews"><strong>No verified customer reviews yet.</strong><p>Reviews will be enabled after real order fulfilment and buyer verification are implemented.</p></div>}</div>
      <div className="z-pdp-related"><div className="z-pdp-related-title"><span>KEEP EXPLORING</span><h3>You might also like</h3></div><div className="z-pdp-related-grid">{related.length ? related.map(p => <button key={p.id} onClick={() => onProduct(p)}><img src={imageFor(p)} alt={p.name} onError={e => {e.currentTarget.onerror = null; e.currentTarget.src = p.image || '/products/blazer.svg';}}/><span>{p.stores.name}</span><strong>{p.name}</strong><b>{money(p.price)}</b></button>) : <p>More pieces are coming to this collection.</p>}</div></div>
      <p className="z-pdp-demo-note">ZAVÉQ DEVELOPMENT PREVIEW · DEMO CHECKOUT · NO REAL PAYMENTS</p>
    </section>
  </div>;
}
