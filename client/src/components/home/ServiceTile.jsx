import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import PriceTag from '../PriceTag';
import StarRating from '../StarRating';
import { soldCountText } from '../../lib/soldCount';
import { ArrowLeftIcon } from '../icons';
import CategoryIcon from '../CategoryIcon';

const NEW_BADGE_DAYS = 21;

function isNewService(service) {
  if (!service.createdAt) return false;
  const age = Date.now() - new Date(service.createdAt).getTime();
  return age >= 0 && age < NEW_BADGE_DAYS * 24 * 60 * 60 * 1000;
}

/* Category-tinted gradients for the no-image placeholder — deterministic per
   category (same category always gets the same tint), gold identity kept */
const PLACEHOLDER_TINTS = [
  'from-indigo-500/[0.22] via-coal to-night',
  'from-gold/[0.22] via-coal to-night',
  'from-emerald-500/[0.20] via-coal to-night',
  'from-sky-500/[0.20] via-coal to-night',
  'from-rose-500/[0.18] via-coal to-night',
  'from-violet-500/[0.20] via-coal to-night',
];

function tintFor(slug = '') {
  let hash = 0;
  for (const ch of String(slug)) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  return PLACEHOLDER_TINTS[hash % PLACEHOLDER_TINTS.length];
}

/* Professional stand-in when a service has no uploaded image: category-tinted
   gradient + big category icon + category name — never an empty dark box */
function CategoryPlaceholder({ service }) {
  const category = service.category || {};
  return (
    <div
      className={`relative flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-bl ${tintFor(
        category.slug
      )}`}
    >
      <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-70" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-gold/40 to-transparent" />
      <span className="icon-tile relative h-12 w-12 text-2xl transition group-hover:scale-110 group-hover:border-gold/40">
        <CategoryIcon icon={category.icon} fallback="✦" />
      </span>
      {category.name && (
        <span className="relative text-[11px] font-black tracking-wide text-gold/80">
          {category.name}
        </span>
      )}
    </div>
  );
}

/* Compact marketplace card used inside the homepage carousels.
   Uniform 16:9 image (real photo or category placeholder), tightly clamped
   text and equal heights so rows stay dense and aligned. */
export default function ServiceTile({ service }) {
  const { t } = useTranslation('home');
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = service.image && !imgFailed;
  const hasDiscount = service.discountInfo?.active;

  return (
    <LocaleLink
      to={`/services/${service.slug}`}
      // draggable=false: a mouse-drag starting ON the card must scroll the
      // rail (pointer events), not start a native link drag that cancels it
      draggable="false"
      // Width comes from the parent .card-track container query (exact N-card
      // fit per track width) — never a fixed pixel width that clips at edges
      className="group relative z-0 flex shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-white/5 bg-gradient-to-b from-card to-coal transition-all duration-300 hover:z-10 hover:-translate-y-1 hover:border-gold/25 hover:shadow-card-up"
    >
      {/* Uniform aspect ratio → no layout shift, no cropped surprises */}
      <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-white/5 bg-night">
        {showImage ? (
          <img
            src={service.image}
            alt={service.imageAlt || service.title}
            loading="lazy"
            decoding="async"
            draggable="false"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-contain object-center transition duration-500 group-hover:scale-105"
          />
        ) : (
          <CategoryPlaceholder service={service} />
        )}
        {/* Badges over the image */}
        <div className="absolute start-2 top-2 flex flex-wrap gap-1.5">
          {hasDiscount && (
            <span className="rounded-full bg-red-500/90 px-2 py-0.5 text-[10px] font-black text-white" dir="ltr">
              -{service.discountInfo.percent}%
            </span>
          )}
          {/* `featured` is an admin checkbox, NOT a sales figure. It used to
              render as "الأكثر طلباً", which claimed a product was best-selling
              when it might have zero orders. */}
          {service.featured && (
            <span className="rounded-full bg-gradient-to-l from-gold-dark to-gold px-2 py-0.5 text-[10px] font-black text-night">
              {t('tile.featuredBadge')}
            </span>
          )}
          {!service.featured && isNewService(service) && (
            <span className="rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-black text-white">
              {t('tile.newBadge')}
            </span>
          )}
        </div>
        {/* Same veil for both no-buy states, each named truthfully: the
            admin's switch vs a tracked stock that ran out */}
        {(!service.available ||
          (service.stock?.enabled === true && !service.stock.inStock)) && (
          <div className="absolute inset-0 flex items-center justify-center bg-night/70 backdrop-blur-[1px]">
            <span className="badge bg-red-500/15 text-red-400 ring-1 ring-red-500/30">
              {service.available ? t('tile.outOfStock') : t('tile.unavailable')}
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        {service.category?.name && (
          <span className="text-[11px] font-bold text-gold/80">
            <CategoryIcon icon={service.category.icon} className="me-1" />
            {service.category.name}
          </span>
        )}
        <h3 className="line-clamp-1 text-sm font-extrabold text-white transition group-hover:text-gold-light">
          {service.title}
        </h3>
        <p className="line-clamp-2 min-h-[2.4rem] text-xs leading-relaxed text-neutral-400">
          {service.shortDescription}
        </p>

        {/* Compact social proof — either half renders only when it has data */}
        {(service.rating?.count > 0 || service.soldTotal > 0) && (
          <span className="flex items-center gap-2 text-[11px] text-neutral-400">
            {service.rating?.count > 0 && (
              <span className="inline-flex items-center gap-1">
                <StarRating value={service.rating.average} size="sm" />
                <span>({service.rating.count})</span>
              </span>
            )}
            {service.soldTotal > 0 && (
              <span className="truncate">{soldCountText(service.soldTotal, t)}</span>
            )}
          </span>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
          <span className="min-w-0 truncate text-sm font-black text-gold">
            <PriceTag service={service} showBadge={false} />
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-bold text-neutral-300 transition group-hover:border-gold/40 group-hover:bg-gold/5 group-hover:text-gold">
            {t('tile.details')}
            <ArrowLeftIcon className="h-3 w-3" />
          </span>
        </div>
      </div>
    </LocaleLink>
  );
}
