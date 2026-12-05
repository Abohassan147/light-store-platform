import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import StarRating from '../StarRating';
import ReviewForm from './ReviewForm';
import { orderItems } from '../../utils/orderItems';

/* "Rate your purchase" block inside the customer's own order page.

   The service page already carries the review form, but a customer who never
   revisits the product page never sees it — the order page is where they
   land from "طلباتي", so the invitation lives here too. Renders only for a
   delivered/completed order; every service line asks the eligibility
   endpoint, eligible lines get the SAME ReviewForm the service page uses
   (same POST, same server-side re-verification), and a line already reviewed
   shows that review's moderation state instead. Invisible for everything
   else — exactly like ReviewsSection's discipline. */
const DONE_STATUSES = ['delivered', 'completed'];

const STATUS_TONES = {
  pending: 'text-amber-400',
  approved: 'text-emerald-400',
  rejected: 'text-red-400',
};

export default function OrderReviewPrompt({ order }) {
  const { t } = useTranslation('account');
  const [rows, setRows] = useState(null);

  const finished = DONE_STATUSES.includes(order?.status);

  // A deleted service arrives as a null populate — its line can never be
  // reviewed (the review would have no page to appear on), so it is counted
  // separately and explained instead of silently vanishing.
  const removedCount = orderItems(order).filter(
    (line) => !(typeof line.service === 'object' ? line.service?._id : line.service)
  ).length;

  useEffect(() => {
    if (!finished) return undefined;
    let alive = true;
    const seen = new Set();
    const targets = [];
    for (const line of orderItems(order)) {
      const id = typeof line.service === 'object' ? line.service?._id : line.service;
      if (!id || seen.has(String(id))) continue;
      seen.add(String(id));
      targets.push({ id: String(id), title: line.serviceSnapshot?.title || '' });
    }
    Promise.all(
      targets.map((s) =>
        api.get(`/reviews/eligibility/${s.id}`).then(
          ({ data }) => ({ ...s, ...data }),
          () => null // service deleted / request failed — skip the line
        )
      )
    ).then((list) => {
      if (alive) setRows(list.filter(Boolean));
    });
    return () => {
      alive = false;
    };
  }, [order?._id, finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!finished || !rows) return null;
  const actionable = rows.filter((r) => r.eligible || r.existingReview);
  if (!actionable.length) {
    // Every reviewable line gone but some lines pointed at deleted services —
    // say so instead of leaving an unexplained gap
    if (removedCount > 0) {
      return (
        <div className="border-t border-white/5 pt-5">
          <p className="rounded-xl border border-white/10 bg-night/60 px-4 py-3 text-xs text-neutral-500">
            {t('orderDetails.review.removed')}
          </p>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="border-t border-white/5 pt-5">
      <div className="mb-3 rounded-xl border border-gold/25 bg-gold/10 px-4 py-3">
        <h2 className="font-extrabold text-gold">⭐ {t('orderDetails.review.title')}</h2>
        <p className="mt-1 text-xs leading-relaxed text-neutral-300">
          {t('orderDetails.review.subtitle')}
        </p>
      </div>

      <div className="space-y-3">
        {actionable.map((row) => (
          <div key={row.id}>
            {actionable.length > 1 && (
              <p className="mb-1.5 text-sm font-bold text-white">{row.title}</p>
            )}
            {row.eligible ? (
              <ReviewForm serviceId={row.id} orderId={row.orderId} />
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-night/60 px-4 py-3">
                <StarRating value={row.existingReview.rating} />
                <span
                  className={`text-xs font-bold ${STATUS_TONES[row.existingReview.status] || 'text-neutral-400'}`}
                >
                  {t(`orderDetails.review.status.${row.existingReview.status}`)}
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
