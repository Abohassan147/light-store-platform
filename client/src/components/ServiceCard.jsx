import { useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import AvailabilityBadge from './AvailabilityBadge';
import OrderButton from './OrderButton';
import AddToCartButton from './AddToCartButton';
import PriceTag from './PriceTag';
import StarRating from './StarRating';
import StockBadge from './StockBadge';
import SoldCounter from './SoldCounter';
import { LocaleLink } from '../i18n/LocaleLink';
import { ClockIcon, TagIcon } from './icons';
import CategoryIcon from './CategoryIcon';

/* Image header with a premium gradient/icon fallback when the service has no
   image or the image fails to load. The promo badges live ON the image
   (same visual language as home/ServiceTile) instead of a separate row. */
function CardImage({ service }) {
  const { t } = useTranslation('services');
  const [failed, setFailed] = useState(false);
  const showImage = service.image && !failed;

  return (
    <div className="relative -mx-6 -mt-6 mb-1 aspect-[4/3] overflow-hidden border-b border-white/5 bg-night">
      {showImage ? (
        <img
          src={service.image}
          alt={service.imageAlt || service.title}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain object-center transition duration-500 group-hover:scale-105"
        />
      ) : (
        <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-b from-coal to-night">
          <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-60" />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.1),transparent_70%)]" />
          <span className="icon-tile relative h-14 w-14 text-2xl group-hover:scale-110 group-hover:border-gold/40">
            <CategoryIcon icon={service.category?.icon} fallback="✦" />
          </span>
        </div>
      )}
      <div className="absolute start-2 top-2 flex flex-wrap gap-1.5">
        {service.discountInfo?.active && (
          <span className="rounded-full bg-red-500/90 px-2.5 py-0.5 text-[11px] font-black text-white" dir="ltr">
            -{service.discountInfo.percent}%
          </span>
        )}
        {service.featured && (
          <span className="rounded-full bg-gradient-to-l from-gold-dark to-gold px-2.5 py-0.5 text-[11px] font-black text-night">
            {t('card.featuredBadge')}
          </span>
        )}
      </div>
    </div>
  );
}

export default function ServiceCard({ service }) {
  const { t } = useTranslation('services');
  // The one buy/no-buy verdict the API derives (admin switch AND stock);
  // ?? keeps pre-deploy cached payloads behaving exactly as before
  const purchasable = service.purchasable ?? service.available;
  const soldOut = service.available && service.stock?.enabled === true && !service.stock.inStock;
  const rating = service.rating;

  return (
    <motion.article
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.35 }}
      className="card-premium group relative flex flex-col gap-4"
    >
      <CardImage service={service} />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {service.category?.name && (
            <span className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-gold/80">
              <CategoryIcon icon={service.category.icon} className="text-[13px]" />
              {service.category.name}
            </span>
          )}
          <h3 className="text-lg font-extrabold text-white transition group-hover:text-gold-light">
            {/* Stretched link: the whole card navigates to the details page
                (the old third "تفاصيل الخدمة" button). The action buttons
                below sit on z-10, above the ::after overlay. */}
            <LocaleLink
              to={`/services/${service.slug}`}
              className="after:absolute after:inset-0 after:z-0 after:content-['']"
            >
              {service.title}
            </LocaleLink>
          </h3>
          {/* Social proof — completely absent until the first approved review
              (or an admin baseline): never "0 stars" */}
          {rating?.count > 0 && (
            <span className="mt-1 flex items-center gap-1.5">
              <StarRating value={rating.average} size="sm" />
              <span className="text-xs text-neutral-400" >
                {rating.average} ({t('reviews.count', { count: rating.count })})
              </span>
            </span>
          )}
        </div>
        <AvailabilityBadge service={service} />
      </div>

      {/* line-clamp keeps every card the same height inside the grid —
          uneven descriptions used to stagger the rows */}
      <p className="line-clamp-2 flex-1 text-sm leading-relaxed text-neutral-400">
        {service.shortDescription}
      </p>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-white/5 bg-night/60 px-4 py-3 text-sm">
        <span className="flex items-center gap-1.5 font-black text-gold">
          <TagIcon />
          <PriceTag service={service} showBadge={false} />
        </span>
        {service.deliveryTime && (
          <span className="flex items-center gap-1.5 text-neutral-400">
            <ClockIcon />
            {service.deliveryTime}
          </span>
        )}
        <SoldCounter soldTotal={service.soldTotal} />
      </div>

      {/* Sold out already shows on the AvailabilityBadge above — this row
          only adds the low-stock urgency count */}
      {service.stock?.inStock && <StockBadge stock={service.stock} className="self-start" />}

      {/* Two-column action row (primary order + compact cart) replaces the
          old three stacked buttons; details now lives on the whole card. */}
      <div className="relative z-10 flex items-stretch gap-2">
        <div className="min-w-0 flex-1">
          <OrderButton
            service={service}
            available={purchasable}
            unavailableLabel={soldOut ? t('card.soldOut') : t('card.unavailable')}
          />
        </div>
        {purchasable && service.payable && (
          <AddToCartButton
            service={service}
            compact
            className="btn-outline shrink-0 px-4 text-base"
          />
        )}
      </div>
    </motion.article>
  );
}
