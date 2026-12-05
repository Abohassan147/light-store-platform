// Price display with discount support. The plain label is composed
// client-side from the STRUCTURED pricing fields (displayPriceKind +
// displayFinalPrice + currency — see lib/priceLabel.js) so the English
// storefront never shows the Arabic server-rendered `displayPrice`; that
// string remains only as the fallback for old/cached responses. Discounts
// keep using discountInfo + currency exactly as before.
import { useTranslation } from 'react-i18next';
import { formatMoney } from '../utils/money';
import { priceTagLabel } from '../lib/priceLabel';

export function DiscountBadge({ percent, className = '' }) {
  if (!percent) return null;
  return (
    <span
      className={`inline-flex items-center rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-black text-red-400 ring-1 ring-red-500/30 ${className}`}
      dir="ltr"
    >
      -{percent}%
    </span>
  );
}

export default function PriceTag({ service, showBadge = true }) {
  const { t } = useTranslation('common');
  const d = service?.discountInfo;
  const currency = service?.currency || 'usd';
  // Discount numbers exist only for fixed-price services — the server already
  // omits discountInfo for quote/starts_from, and this guard keeps stale or
  // cached responses from ever rendering a struck-through price for them.
  if (!d?.active || service?.priceType !== 'fixed') {
    return <span>{priceTagLabel(service, t)}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-normal text-neutral-500 line-through decoration-red-400/60">
        {formatMoney(d.originalAmount, currency)}
      </span>
      <span className="font-black text-gold">
        {formatMoney(d.finalAmount, currency)}
      </span>
      {showBadge && <DiscountBadge percent={d.percent} />}
    </span>
  );
}
