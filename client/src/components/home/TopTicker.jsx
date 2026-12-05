import { useEffect, useState } from 'react';
import api from '../../api/axios';
import { AdLink } from './adUtils';

/* Thin announcement bar above the header — messages come from the admin
   homepage-ads system (placement: top_ticker). Renders nothing when there
   are no live ticker ads. */
export default function TopTicker() {
  const [ads, setAds] = useState([]);

  useEffect(() => {
    let alive = true;
    api
      .get('/homepage-ads', { params: { placement: 'top_ticker' } })
      .then(({ data }) => {
        if (alive && Array.isArray(data)) setAds(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!ads.length) return null;

  // Short lists are repeated so the strip is never sparse, then the whole
  // strip is rendered twice — the +50% RTL marquee loops seamlessly.
  const repeat = Math.max(1, Math.ceil(8 / ads.length));

  const strip = (prefix, hidden) => (
    <div className="flex items-center" aria-hidden={hidden || undefined}>
      {Array.from({ length: repeat }, (_, r) =>
        ads.map((ad) => (
          <AdLink
            key={`${prefix}-${r}-${ad._id}`}
            href={ad.buttonLink}
            className="mx-6 inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-xs font-bold text-neutral-300 transition hover:text-gold"
          >
            {ad.badge && (
              <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-black text-gold">
                {ad.badge}
              </span>
            )}
            <span>{ad.title}</span>
            {ad.subtitle && <span className="font-medium text-neutral-500">— {ad.subtitle}</span>}
          </AdLink>
        ))
      )}
    </div>
  );

  return (
    <div className="pause-on-hover relative z-50 overflow-hidden border-b border-white/5 bg-coal">
      <div className="flex h-9 w-max animate-marquee items-center">
        {strip('a', false)}
        {strip('b', true)}
      </div>
    </div>
  );
}
