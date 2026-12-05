import { useTranslation } from 'react-i18next';

// Availability badge. Two call shapes:
//   <AvailabilityBadge available={bool} />   — legacy, admin views (manual switch only)
//   <AvailabilityBadge service={service} />  — storefront: distinguishes the
//     admin's "غير متاح حالياً" decision from a tracked stock that ran out
//     ("نفذت الكمية"), which comes back on its own once restocked.
export default function AvailabilityBadge({ available, service }) {
  const { t } = useTranslation('common');
  const manuallyOff = service ? service.available === false : !available;
  const soldOut =
    !manuallyOff && service?.stock?.enabled === true && service.stock.inStock === false;

  if (!manuallyOff && !soldOut) {
    return (
      <span className="badge bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/30">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        {t('availability.available')}
      </span>
    );
  }
  return (
    <span className="badge bg-red-500/10 text-red-400 ring-1 ring-red-500/30">
      <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
      {soldOut ? t('stock.soldOut') : t('availability.unavailable')}
    </span>
  );
}
