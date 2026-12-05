import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import api, { apiErrorMessage } from '../../api/axios';
import StarRating from '../StarRating';
import { reviewFormIssue } from '../../lib/reviews';

/* Submission form — rendered ONLY when the eligibility endpoint said yes
   (verified buyer with an unreviewed delivered/completed order). The server
   re-verifies everything; this is UX, not a security boundary. */
export default function ReviewForm({ serviceId, orderId, onSubmitted }) {
  const { t } = useTranslation('services');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  if (done) {
    return (
      <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-400">
        ✓ {done}
      </p>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    // reviewFormIssue returns an i18n KEY (services namespace) or ''
    const issue = reviewFormIssue({ rating, comment });
    if (issue) {
      setError(t(issue));
      return;
    }
    setSending(true);
    setError('');
    try {
      const { data } = await api.post('/reviews', { serviceId, orderId, rating, comment });
      setDone(data.message || t('reviews.form.thanks'));
      onSubmitted?.(data.review);
    } catch (err) {
      setError(apiErrorMessage(err, t('reviews.form.sendError')));
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-gold/15 bg-gold/[0.03] p-4">
      <h3 className="mb-1 text-sm font-extrabold text-white">{t('reviews.form.title')}</h3>
      <p className="mb-3 text-xs text-neutral-400">
        {t('reviews.form.subtitle')}
      </p>

      <div className="mb-3 flex items-center gap-3">
        <StarRating value={rating} size="lg" onChange={setRating} />
        {rating > 0 && (
          <span className="text-xs font-bold text-gold" dir="ltr">
            {rating}/5
          </span>
        )}
      </div>

      <textarea
        className="input min-h-24 text-sm"
        placeholder={t('reviews.form.commentPlaceholder')}
        maxLength={1000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />

      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}

      <button type="submit" disabled={sending} className="btn-gold mt-3 px-6 py-2 text-sm">
        {sending ? t('reviews.form.sending') : t('reviews.form.submit')}
      </button>
    </form>
  );
}
