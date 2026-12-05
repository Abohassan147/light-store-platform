import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useUser } from '../../context/UserContext';
import RatingDistribution from './RatingDistribution';
import ReviewList from './ReviewList';
import ReviewForm from './ReviewForm';

/* The reviews block on the service page.

   Data comes from two places: the public reviews endpoint (approved reviews +
   star distribution, no auth) and — only for a signed-in customer — the
   eligibility endpoint, which decides whether the submission form appears at
   all. A customer with a pending/rejected review sees their own state instead
   of the form. The whole section renders nothing while the service has no
   reviews AND the viewer can't add one — the page then looks exactly as it
   did before this feature existed. */
export default function ReviewsSection({ service }) {
  const { t } = useTranslation('services');
  const { user } = useUser();
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [eligibility, setEligibility] = useState(null);

  useEffect(() => {
    setPage(1);
    setData(null);
  }, [service?.slug]);

  useEffect(() => {
    if (!service?.slug) return;
    api
      .get(`/services/${service.slug}/reviews`, { params: { page } })
      .then((res) => setData(res.data))
      .catch(() => setData(null));
  }, [service?.slug, page]);

  useEffect(() => {
    setEligibility(null);
    if (!user || !service?._id) return;
    api
      .get(`/reviews/eligibility/${service._id}`)
      .then((res) => setEligibility(res.data))
      .catch(() => setEligibility(null));
  }, [user, service?._id]);

  const total = data?.total || 0;
  const canReview = eligibility?.eligible === true;
  const ownReview = eligibility?.existingReview;

  // Nothing to show and nothing to do → stay invisible
  if (!total && !canReview && !ownReview) return null;

  const rating = service.rating || { average: 0, count: 0 };

  return (
    <section id="reviews" className="mt-10 scroll-mt-24">
      <h2 className="mb-5 text-xl font-extrabold text-white">
        <Trans t={t} i18nKey="reviews.sectionTitle" components={[<span className="gold-text" />]} />
      </h2>

      <div className="space-y-6">
        {rating.count > 0 && (
          <div className="card !border-gold/10">
            <RatingDistribution
              average={rating.average}
              count={rating.count}
              distribution={data?.distribution}
              total={total}
            />
          </div>
        )}

        {canReview && (
          <ReviewForm
            serviceId={service._id}
            orderId={eligibility.orderId}
            onSubmitted={(review) => setEligibility({ eligible: false, existingReview: review })}
          />
        )}
        {!canReview && ownReview?.status === 'pending' && (
          <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm text-amber-400">
            {t('reviews.pendingNotice')}
          </p>
        )}

        {total > 0 && (
          <ReviewList
            reviews={data?.reviews || []}
            page={data?.page || 1}
            pages={data?.pages || 1}
            onPage={setPage}
          />
        )}
        {total === 0 && rating.count > 0 && (
          <p className="text-sm text-neutral-500">{t('reviews.noWritten')}</p>
        )}
      </div>
    </section>
  );
}
