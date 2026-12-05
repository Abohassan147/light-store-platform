/* Honest image preview.

   The old preview rendered every image `object-cover` inside a fixed
   h-24 w-36 box. That is accurate for service cards (the storefront really
   does crop those) but WRONG for section and category banners, which
   GroupBanner/CategoryBanner render at their natural size, uncropped and full
   width — which is exactly why Category and HomeGroup store imageWidth and
   imageHeight in the first place. So the admin approved a neat 3:2 thumbnail
   and shipped a 6:1 strip, or vice versa.

   mode='natural' previews the real thing and states the dimensions. When
   `targetRatio` is given, a banner whose aspect deviates by more than 10%
   raises a warning, so sibling section banners stay visually consistent
   instead of each section jumping to a different height.

   `collapsible` keeps the honest preview one click away instead of always
   inline: list pages stack many banners, and at natural size each one fills
   the viewport. Collapsed shows a short cover strip; the dimensions line and
   the aspect warning stay visible either way, since those are the facts the
   admin must not miss. */

import { useState } from 'react';
import Ico from './Ico';

const TOLERANCE = 0.1;

function ratioLabel(ratio) {
  // 4.57:1 reads better than 4.5714285714:1
  return `${ratio.toFixed(2).replace(/\.?0+$/, '')}:1`;
}

export default function AspectPreview({
  src = '',
  alt = '',
  width = 0,
  height = 0,
  mode = 'cover',
  targetRatio = 0,
  collapsible = false,
  className = '',
  emptyLabel = 'بدون صورة',
}) {
  const [expanded, setExpanded] = useState(false);
  if (!src) {
    return (
      <div
        className={`flex h-24 w-36 flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-night text-neutral-600 ${className}`}
      >
        <Ico name="placeholder" className="text-xl text-gold/40" />
        <span className="text-[10px]">{emptyLabel}</span>
      </div>
    );
  }

  if (mode !== 'natural') {
    return (
      <div className={`h-24 w-36 overflow-hidden rounded-lg border border-white/10 bg-night ${className}`}>
        <img src={src} alt={alt} className="h-full w-full object-cover" />
      </div>
    );
  }

  const w = Number(width) || 0;
  const h = Number(height) || 0;
  const ratio = w > 0 && h > 0 ? w / h : 0;
  const target = Number(targetRatio) || 0;
  const offTarget = ratio > 0 && target > 0 && Math.abs(ratio - target) / target > TOLERANCE;

  const showFull = !collapsible || expanded;

  return (
    <div className={className}>
      {showFull ? (
        <div className="overflow-hidden rounded-lg border border-white/10 bg-night">
          {/* No object-fit and no fixed height: this is how the storefront draws
              it — full width, natural aspect. width/height reserve the space. */}
          <img
            src={src}
            alt={alt}
            width={w || undefined}
            height={h || undefined}
            className="h-auto w-full"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="group relative block w-full overflow-hidden rounded-lg border border-white/10 bg-night"
        >
          <img src={src} alt={alt} loading="lazy" className="h-16 w-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-bold text-white transition group-hover:bg-black/25">
            عرض اللافتة بالحجم الكامل
          </span>
        </button>
      )}

      {collapsible && expanded && (
        <button type="button" onClick={() => setExpanded(false)} className="btn-ghost mt-2">
          تصغير المعاينة
        </button>
      )}

      <p className="field-hint">
        {w > 0 && h > 0 ? (
          <>
            <span dir="ltr">
              {w}×{h}
            </span>{' '}
            · نسبة <span dir="ltr">{ratioLabel(ratio)}</span> · تُعرض بمقاسها الطبيعي بدون قص
          </>
        ) : (
          'تُعرض بمقاسها الطبيعي بدون قص'
        )}
      </p>

      {offTarget && (
        <p className="alert-warn mt-2 text-xs">
          <Ico name="warning" className="me-1 inline-block h-3.5 w-3.5 align-[-0.15em]" />
          نسبة هذه الصورة <span dir="ltr">{ratioLabel(ratio)}</span> بينما بقية اللافتات قريبة من{' '}
          <span dir="ltr">{ratioLabel(target)}</span> — سيظهر هذا القسم بارتفاع مختلف عن جيرانه.
        </p>
      )}
    </div>
  );
}
