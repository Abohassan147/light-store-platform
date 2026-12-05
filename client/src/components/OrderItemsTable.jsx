import { useTranslation } from 'react-i18next';
import { orderItems, orderTotalUnits } from '../utils/orderItems';
import { formatMoney } from '../utils/money';

/* The lines of an order, for the admin and customer detail pages.

   Driven by orderItems(), so a pre-cart order takes the SAME path — it just
   yields one line — and neither page needs a legacy branch.

   Translated through the `orders` namespace: the admin pages render under the
   same i18n provider with Arabic active, so t() keeps returning the exact
   Arabic strings there with no admin edits.

   Renders nothing for a single-line order: one service with one quantity is
   already fully described by the header and the amount above it, and a
   one-row table there would be noise. */
export default function OrderItemsTable({ order, divider = true }) {
  const { t } = useTranslation('orders');
  const items = orderItems(order);
  if (items.length <= 1) return null;

  const currency = order.currency;
  const hasDiscount = items.some(
    (i) => i.pricing?.lineServiceDiscountAmount > 0 || i.pricing?.lineCouponDiscountAmount > 0
  );

  return (
    <div className={divider ? 'border-t border-white/5 pt-5' : ''}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-extrabold text-white">{t('items.title')}</h2>
        <p className="text-xs text-neutral-500">
          {t('items.servicesCount', { count: items.length })} ·{' '}
          {t('items.unitsCount', { count: orderTotalUnits(order) })}
        </p>
      </div>

      <div className="-mx-2 overflow-x-auto px-2">
        <table className="w-full min-w-[30rem] text-start text-sm">
          <thead>
            <tr className="border-b border-white/10 text-xs text-neutral-500">
              <th className="py-2 pe-3 text-start font-bold">{t('items.service')}</th>
              <th className="px-3 py-2 text-start font-bold">{t('items.quantity')}</th>
              <th className="px-3 py-2 text-start font-bold">{t('items.unitPrice')}</th>
              {hasDiscount && <th className="px-3 py-2 text-start font-bold">{t('items.discount')}</th>}
              <th className="ps-3 py-2 text-start font-bold">{t('items.total')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => {
              const p = item.pricing || {};
              const discount =
                (p.lineServiceDiscountAmount || 0) + (p.lineCouponDiscountAmount || 0);
              return (
                <tr key={i} className="border-b border-white/5 last:border-0">
                  <td className="py-3 pe-3 font-bold text-neutral-200">
                    {item.serviceSnapshot?.title || t('items.fallbackTitle')}
                  </td>
                  <td className="px-3 py-3 text-neutral-300" dir="ltr">
                    ×{item.quantity || 1}
                  </td>
                  <td className="px-3 py-3 text-neutral-400" dir="ltr">
                    {formatMoney(p.unitPrice ?? p.unitBasePrice ?? 0, currency)}
                    {p.unitPrice < p.unitBasePrice && (
                      <span className="ms-1.5 text-xs text-neutral-600 line-through">
                        {formatMoney(p.unitBasePrice, currency)}
                      </span>
                    )}
                  </td>
                  {hasDiscount && (
                    <td className="px-3 py-3 text-emerald-400" dir="ltr">
                      {discount > 0 ? `−${formatMoney(discount, currency)}` : '—'}
                    </td>
                  )}
                  <td className="ps-3 py-3 font-bold text-gold" dir="ltr">
                    {formatMoney(p.lineTotal ?? 0, currency)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* Per-item answers. One flat list for a single-service order (identical to
   what both pages showed before), grouped under each service name for a cart —
   orderQuestions are defined per service, so the answers have to say which. */
export function OrderItemAnswers({ order, title, divider = true }) {
  const { t } = useTranslation('orders');
  // Callers may still pass an explicit title (or '' to hide it); the default
  // heading comes from the catalog
  const heading = title === undefined ? t('items.answersTitle') : title;
  const items = orderItems(order);
  const withAnswers = items.filter((item) => item.answers?.length);
  if (!withAnswers.length) return null;
  const multi = items.length > 1;

  return (
    <div className={divider && heading ? 'border-t border-white/5 pt-5' : ''}>
      {heading && <h2 className="mb-3 font-extrabold text-white">{heading}</h2>}
      <div className="space-y-4">
        {withAnswers.map((item, i) => (
          <div key={i}>
            {multi && (
              <p className="mb-1.5 text-xs font-bold text-gold">
                {item.serviceSnapshot?.title || t('items.fallbackTitle')}
              </p>
            )}
            <dl className="space-y-3 text-sm">
              {item.answers.map((a, j) => (
                <div key={j}>
                  <dt className="text-neutral-500">{a.question}</dt>
                  <dd className="mt-0.5 whitespace-pre-line text-neutral-300">{a.answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}
