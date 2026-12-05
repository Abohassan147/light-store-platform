import { useCallback, useEffect, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { StarIcon } from '../../components/icons';

/* Review moderation queue. Reviews arrive 'pending' (verified buyers only —
   the server enforces the delivered/completed-order proof) and appear on the
   storefront ONLY after approval here. Approving/rejecting/deleting re-derives
   the service's star aggregates server-side. */

const STATUS_TABS = [
  { key: 'pending', label: 'قيد الانتظار' },
  { key: 'approved', label: 'معتمدة' },
  { key: 'rejected', label: 'مرفوضة' },
  { key: '', label: 'الكل' },
];

const STATUS_BADGE = {
  pending: { label: 'قيد الانتظار', cls: 'bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/30' },
  approved: { label: 'معتمدة', cls: 'bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/30' },
  rejected: { label: 'مرفوضة', cls: 'bg-red-500/10 text-red-400 ring-1 ring-red-500/30' },
};

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleDateString('ar', { year: 'numeric', month: 'short', day: 'numeric' })
    : '—';

function Stars({ rating }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-gold" dir="ltr">
      {[1, 2, 3, 4, 5].map((i) => (
        <StarIcon key={i} className="h-3.5 w-3.5" filled={i <= rating} />
      ))}
    </span>
  );
}

export default function ReviewsManage() {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(
    (nextStatus = status, nextPage = page) =>
      api
        .get('/admin/reviews', { params: { status: nextStatus || undefined, page: nextPage } })
        .then((res) => setData(res.data))
        .catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل المراجعات'))),
    [status, page]
  );

  useEffect(() => {
    load();
  }, [load]);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const switchTab = (key) => {
    setStatus(key);
    setPage(1);
    setData(null);
  };

  const moderate = async (review, nextStatus) => {
    setBusyId(review._id);
    setError('');
    try {
      await api.patch(`/admin/reviews/${review._id}/status`, { status: nextStatus });
      await load();
      flash(nextStatus === 'approved' ? '✔ اعتُمدت المراجعة وظهرت نجومها' : '✔ رُفضت المراجعة');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تحديث المراجعة'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (review) => {
    if (!window.confirm(`حذف مراجعة «${review.authorName || 'عميل'}» نهائياً؟`)) return;
    setBusyId(review._id);
    setError('');
    try {
      await api.delete(`/admin/reviews/${review._id}`);
      await load();
      flash('✔ حُذفت المراجعة وأُعيد حساب التقييم');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حذف المراجعة'));
    } finally {
      setBusyId(null);
    }
  };

  if (!data && !error) return <Loader />;

  const reviews = data?.reviews || [];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">مراجعات العملاء</h1>
          <p className="mt-1 text-xs text-neutral-500">
            {data?.pendingCount || 0} بانتظار القرار · تظهر المراجعة للعملاء بعد اعتمادها فقط
          </p>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {STATUS_TABS.map((t) => (
          <button
            key={t.key || 'all'}
            type="button"
            onClick={() => switchTab(t.key)}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
              status === t.key
                ? 'bg-gold text-night'
                : 'bg-white/5 text-neutral-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            {t.label}
            {t.key === 'pending' && data?.pendingCount > 0 && (
              <span className="ms-1.5 rounded-full bg-night/20 px-1.5">{data.pendingCount}</span>
            )}
          </button>
        ))}
      </div>

      {notice && (
        <p className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-400">
          {notice}
        </p>
      )}
      {error && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
          {error}
        </p>
      )}

      {reviews.length === 0 ? (
        <EmptyState
          title="لا مراجعات هنا"
          hint={status === 'pending' ? 'كل المراجعات الواردة تمت مراجعتها 🎉' : 'لا نتائج لهذا الفلتر'}
        />
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => {
            const badge = STATUS_BADGE[review.status] || STATUS_BADGE.pending;
            const busy = busyId === review._id;
            return (
              <div key={review._id} className="card space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Stars rating={review.rating} />
                    <span className="text-sm font-extrabold text-white">
                      {review.authorName || review.user?.globalName || review.user?.username || 'عميل'}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <span className="text-[11px] text-neutral-500">{formatDate(review.createdAt)}</span>
                </div>

                <div className="text-xs text-neutral-500">
                  الخدمة:{' '}
                  <span className="font-bold text-neutral-300">{review.service?.title || '—'}</span>
                  {review.order?.orderNumber && (
                    <>
                      {' '}
                      · إثبات الشراء:{' '}
                      <span className="font-mono text-neutral-400" dir="ltr">
                        {review.order.orderNumber}
                      </span>
                    </>
                  )}
                </div>

                {review.comment ? (
                  <p className="whitespace-pre-wrap rounded-lg bg-coal/60 p-3 text-sm leading-relaxed text-neutral-200">
                    {review.comment}
                  </p>
                ) : (
                  <p className="text-xs text-neutral-600">بدون تعليق — تقييم نجوم فقط</p>
                )}

                <div className="flex flex-wrap justify-end gap-1.5">
                  {review.status !== 'approved' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => moderate(review, 'approved')}
                      className="btn-gold px-4 py-1.5 text-xs"
                    >
                      اعتماد
                    </button>
                  )}
                  {review.status !== 'rejected' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => moderate(review, 'rejected')}
                      className="btn-ghost"
                    >
                      رفض
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(review)}
                    className="btn-danger"
                  >
                    حذف
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data?.pages > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            className="btn-ghost"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            السابق
          </button>
          <span className="text-neutral-500">
            {data.page} / {data.pages}
          </span>
          <button
            type="button"
            className="btn-ghost"
            disabled={page >= data.pages}
            onClick={() => setPage((p) => p + 1)}
          >
            التالي
          </button>
        </div>
      )}
    </div>
  );
}
