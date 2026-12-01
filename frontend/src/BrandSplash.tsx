import { useEffect, useState } from 'react';

const HOLD_MS = 3000;
const FADE_MS = 700;

/** First-visit identity with a smooth crossfade into the already-rendered storefront. */
export default function BrandSplash() {
  const [phase, setPhase] = useState<'visible' | 'leaving' | 'hidden'>(() => {
    try {
      const preview = new URLSearchParams(window.location.search).has('previewSplash');
      return preview || sessionStorage.getItem('zaveq-splash-seen') !== '1' ? 'visible' : 'hidden';
    } catch { return 'hidden'; }
  });

  useEffect(() => {
    if (phase === 'hidden') return;
    if (phase === 'visible') {
      try { sessionStorage.setItem('zaveq-splash-seen', '1'); } catch { /* optional */ }
      const hold = window.setTimeout(() => setPhase('leaving'), HOLD_MS);
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPhase('leaving'); };
      window.addEventListener('keydown', onKey);
      return () => { window.clearTimeout(hold); window.removeEventListener('keydown', onKey); };
    }
    const fade = window.setTimeout(() => setPhase('hidden'), FADE_MS);
    return () => window.clearTimeout(fade);
  }, [phase]);

  if (phase === 'hidden') return null;
  return (
    <div className={`z-brand-splash z-brand-splash--${phase}`} aria-label="Welcome to ZAVÉQ" role="status">
      <button type="button" className="z-brand-splash-skip" onClick={() => setPhase('leaving')} aria-label="Skip introduction">Skip</button>
      <div className="z-brand-splash-inner">
        <img src="/zaveq-full-logo.png" alt="ZAVÉQ" fetchPriority="high" />
        <span className="z-brand-splash-subtitle">A NAVHÉRA GROUP VENTURE</span>
      </div>
    </div>
  );
}