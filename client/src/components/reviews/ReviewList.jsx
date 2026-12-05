import { useTranslation } from 'react-i18next';
import StarRating from '../StarRating';
import { formatReviewDate } from '../../lib/reviews';

/* Approved review cards + prev/next paging (the endpoint serves 10 a page). */
export default function ReviewList({ reviews = [], page = 1, pages = 1, onPage }) {
  const { t } = useTranslation('services');
  const customerFallback = t('reviews.customer');

  return (
    <div>
      <ul className="space-y-3">
        {reviews.map((review) => (
          <li key={review._id} className="rounded-xl border border-white/5 bg-night/60 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gold/10 text-sm font-black text-gold">
                  {(review.authorName || customerFallback).trim().charAt(0)}
                </span>
                <div>
                  <p className="text-sm font-extrabold text-white">
                    {review.authorName || customerFallback}
                    <span className="ms-2 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-400 ring-1 ring-emerald-500/30">
                      {t('reviews.verifiedPurchase')}
                    </span>
                  </p>
                  <StarRating value={review.rating} size="sm" />
                </div>
              </div>
              <span className="text-[11px] text-neutral-500">
                {formatReviewDate(review.createdAt)}
              </span>
            </div>
            {review.comment && (
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-300">
                {review.comment}
              </p>
            )}
          </li>
        ))}
      </ul>

      {pages > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            className="btn-outline px-4 py-1.5 text-xs"
            disabled={page <= 1}
            onClick={() => onPage?.(page - 1)}
          >
            {t('reviews.prev')}
          </button>
          <span className="text-neutral-500" dir="ltr">
            {page} / {pages}
          </span>
          <button
            type="button"
            className="btn-outline px-4 py-1.5 text-xs"
            disabled={page >= pages}
            onClick={() => onPage?.(page + 1)}
          >
            {t('reviews.next')}
          </button>
        </div>
      )}
    </div>
  );
}
