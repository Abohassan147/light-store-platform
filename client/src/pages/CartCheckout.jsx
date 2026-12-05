import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api, { apiErrorMessage } from '../api/axios';
import Seo from '../components/Seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import { useCart } from '../context/CartContext';
import { toPreviewItems } from '../lib/cart';
import { cartBlockerText } from '../lib/cartBlockers';
import { formatMoney } from '../utils/money';
import { LocaleLink, useLocaleNavigate } from '../i18n/LocaleLink';

/* Cart checkout: per-service questions, one policy acceptance, one order.

   The preview is re-fetched here rather than passed through router state, so
   the prices and the blockers are the CURRENT ones — a customer can sit on the
   cart page for an hour before clicking through. */
export default function CartCheckout() {
  const { t } = useTranslation('cart');
  const cart = useCart();
  const navigate = useLocaleNavigate();
  const { state } = useLocation();
  const couponCode = state?.couponCode || '';

  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState({}); // { [serviceId]: { [label]: value } }
  const [note, setNote] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!cart.items.length) {
      setLoading(false);
      return;
    }
    api
      .post('/cart/preview', { items: toPreviewItems(cart.items), couponCode })
      .then(({ data }) => setPreview(data))
      .catch((err) => setError(apiErrorMessage(err, t('checkout.loadError'))))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setAnswer = (serviceId, label, value) =>
    setAnswers((a) => ({ ...a, [serviceId]: { ...a[serviceId], [label]: value } }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!agreed) {
      setError(t('checkout.agreeRequired'));
      return;
    }
    // "Tick at least one" cannot be expressed with native `required` on
    // checkboxes — checked here per line (the server enforces it too).
    for (const item of preview.items) {
      const missing = (item.orderQuestions || []).find(
        (q) => q.type === 'multiselect' && q.required && !(answers[item.serviceId]?.[q.label] || []).length
      );
      if (missing) {
        setError(t('checkout.multiRequired', { label: missing.label, service: item.title }));
        return;
      }
    }
    setSubmitting(true);
    setError('');
    try {
      const { data } = await api.post('/orders', {
        items: preview.items.map((item) => ({
          serviceId: item.serviceId,
          quantity: item.quantity,
          // multiselect answers travel as an ARRAY of ticked options; the
          // server validates each and stores them joined
          answers: (item.orderQuestions || []).map((q) => ({
            question: q.label,
            answer:
              q.type === 'multiselect'
                ? answers[item.serviceId]?.[q.label] || []
                : answers[item.serviceId]?.[q.label] || '',
          })),
        })),
        customerNote: note,
        // Only the CODE — every amount is computed server-side
        couponCode,
        acceptedTerms: true,
        acceptedRefundPolicy: true,
      });

      // Cleared BEFORE the redirect: a customer who closes the tab mid-payment
      // must not come back to a cart pointing at an order that already exists.
      // An abandoned payment is recoverable from the order page.
      cart.clear();

      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      navigate(`/account/orders/${data.order._id}`);
    } catch (err) {
      setError(apiErrorMessage(err, t('checkout.submitError')));
      setSubmitting(false);
    }
  };

  if (loading) return <Loader />;

  if (!cart.items.length || !preview?.items?.length) {
    return (
      <div className="container-page py-16">
        <Seo title={t('checkout.seoTitle')} noindex />
        <EmptyState
          title={t('empty.title')}
          description={t('checkout.emptyDescription')}
          action={
            <LocaleLink to="/services" className="btn-gold">
              {t('empty.browse')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  // The server already refused; showing the form would promise what it will
  // reject
  if (!preview.canCheckout) {
    return (
      <div className="container-page py-16">
        <Seo title={t('checkout.seoTitle')} noindex />
        <div className="mx-auto max-w-xl space-y-4">
          <h1 className="text-xl font-black text-white">{t('checkout.blockedTitle')}</h1>
          {preview.blockers?.map((b) => (
            <p key={b.code + b.message} className="alert-warn text-sm leading-relaxed">
              {cartBlockerText(b, t)}
            </p>
          ))}
          <div className="flex gap-3">
            <LocaleLink to="/cart" className="btn-outline">
              {t('checkout.backToCart')}
            </LocaleLink>
            <LocaleLink to="/account/orders" className="btn-gold">
              {t('checkout.myOrders')}
            </LocaleLink>
          </div>
        </div>
      </div>
    );
  }

  const currency = preview.pricing.currency;

  return (
    <div className="container-page py-10">
      <Seo title={t('checkout.seoTitle')} noindex />
      <nav className="mb-6 text-sm text-neutral-500">
        <LocaleLink to="/cart" className="hover:text-gold">
          {t('checkout.breadcrumbCart')}
        </LocaleLink>
        <span className="mx-2">/</span>
        <span className="text-neutral-300">{t('checkout.breadcrumbCheckout')}</span>
      </nav>

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={handleSubmit} className="card space-y-6 lg:col-span-2">
          {/* Questions are defined PER SERVICE, so they are grouped by service */}
          {preview.items.map((item) => (
            <div key={item.serviceId} className="border-b border-white/5 pb-5 last:border-0 last:pb-0">
              <h2 className="mb-1 font-extrabold text-white">
                {item.title}
                {item.quantity > 1 && (
                  <span className="ms-2 text-sm font-normal text-gold" dir="ltr">
                    ×{item.quantity}
                  </span>
                )}
              </h2>
              {!item.orderQuestions?.length ? (
                <p className="text-xs text-neutral-500">{t('checkout.noQuestions')}</p>
              ) : (
                <div className="mt-3 space-y-4">
                  {item.orderQuestions.map((q) => (
                    <div key={q.label}>
                      <label className="label">
                        {q.label}
                        {q.required && <span className="text-red-400"> *</span>}
                      </label>
                      {/* A select saved with no options (legacy admin data)
                          degrades to a free-text input — an empty dropdown is
                          unanswerable */}
                      {q.type === 'multiselect' && (q.options || []).length > 0 ? (
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          {q.options.map((opt) => {
                            const picked = answers[item.serviceId]?.[q.label] || [];
                            const checked = Array.isArray(picked) && picked.includes(opt);
                            return (
                              <label
                                key={opt}
                                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition ${
                                  checked
                                    ? 'border-gold/60 bg-gold/10 text-gold-light'
                                    : 'border-white/10 bg-coal text-neutral-300 hover:border-gold/30'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const current = Array.isArray(picked) ? picked : [];
                                    setAnswer(
                                      item.serviceId,
                                      q.label,
                                      e.target.checked ? [...current, opt] : current.filter((v) => v !== opt)
                                    );
                                  }}
                                  className="h-4 w-4 shrink-0 rounded accent-gold"
                                />
                                {opt}
                              </label>
                            );
                          })}
                        </div>
                      ) : q.type === 'select' && (q.options || []).length > 0 ? (
                        <select
                          className="input"
                          required={q.required}
                          value={answers[item.serviceId]?.[q.label] || ''}
                          onChange={(e) => setAnswer(item.serviceId, q.label, e.target.value)}
                        >
                          <option value="">{t('checkout.selectPlaceholder')}</option>
                          {q.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : q.type === 'textarea' ? (
                        <textarea
                          className="input min-h-24"
                          required={q.required}
                          value={answers[item.serviceId]?.[q.label] || ''}
                          onChange={(e) => setAnswer(item.serviceId, q.label, e.target.value)}
                        />
                      ) : (
                        <input
                          className="input"
                          required={q.required}
                          value={answers[item.serviceId]?.[q.label] || ''}
                          onChange={(e) => setAnswer(item.serviceId, q.label, e.target.value)}
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          <div>
            <label className="label">{t('checkout.noteLabel')}</label>
            <textarea
              className="input min-h-24"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={2000}
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-night/60 p-4 text-sm">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
            />
            {/* Must name ALL six policies: the server snapshots the customer's
                acceptance of every one of them onto the order, so every one has
                to actually be shown here (parity with OrderForm). */}
            <span className="leading-relaxed text-neutral-300">
              {t('agree.prefix')}{' '}
              <LocaleLink to="/terms" className="text-gold hover:underline" target="_blank">
                {t('agree.terms')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink to="/refund-policy" className="text-gold hover:underline" target="_blank">
                {t('agree.refund')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink to="/privacy-policy" className="text-gold hover:underline" target="_blank">
                {t('agree.privacy')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink to="/acceptable-use-policy" className="text-gold hover:underline" target="_blank">
                {t('agree.acceptableUse')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink to="/support-policy" className="text-gold hover:underline" target="_blank">
                {t('agree.support')}
              </LocaleLink>{' '}
              {t('agree.and')}{' '}
              <LocaleLink to="/cookie-policy" className="text-gold hover:underline" target="_blank">
                {t('agree.cookies')}
              </LocaleLink>
              {t('agree.suffix')}
            </span>
          </label>

          {error && <p className="alert-error text-sm">{error}</p>}

          <button type="submit" disabled={submitting} className="btn-gold w-full">
            {submitting
              ? t('checkout.submitting')
              : t('checkout.submitWithAmount', {
                  amount: formatMoney(preview.pricing.finalPrice, currency),
                })}
          </button>
        </form>

        <aside>
          <div className="card sticky top-24 !border-gold/15">
            <h2 className="mb-3 font-extrabold text-white">{t('checkout.yourOrder')}</h2>
            <ul className="space-y-2 text-sm">
              {preview.items.map((item) => (
                <li key={item.serviceId} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate text-neutral-300">
                    {item.title}
                    {item.quantity > 1 && <span className="text-neutral-500"> ×{item.quantity}</span>}
                  </span>
                  <span className="shrink-0 text-neutral-200" dir="ltr">
                    {formatMoney(item.lineTotal, currency)}
                  </span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1.5 border-t border-white/5 pt-3 text-sm">
              {preview.pricing.serviceDiscountAmount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-neutral-400">{t('summary.offerDiscount')}</dt>
                  <dd className="text-emerald-400" dir="ltr">
                    −{formatMoney(preview.pricing.serviceDiscountAmount, currency)}
                  </dd>
                </div>
              )}
              {preview.pricing.couponDiscountAmount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-neutral-400">{t('summary.couponDiscount')}</dt>
                  <dd className="text-emerald-400" dir="ltr">
                    −{formatMoney(preview.pricing.couponDiscountAmount, currency)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between border-t border-white/5 pt-2 text-base">
                <dt className="font-extrabold text-white">{t('summary.total')}</dt>
                <dd className="font-black text-gold" dir="ltr">
                  {formatMoney(preview.pricing.finalPrice, currency)}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}
