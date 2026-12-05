import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api, { apiErrorMessage } from '../api/axios';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import PriceTag from '../components/PriceTag';
import { formatMoney } from '../utils/money';
import { DiscordIcon, CheckIcon, ClockIcon, TagIcon } from '../components/icons';
import { copyOrderMessage } from '../utils/orderStatus';
import QuantityStepper from '../components/QuantityStepper';
import { LocaleLink } from '../i18n/LocaleLink';

export default function OrderForm() {
  const { slug } = useParams();
  const { t } = useTranslation('orders');
  const [service, setService] = useState(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState({});
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // { order, discordTicketUrl, ticketCreated, message }
  const [copied, setCopied] = useState(false);
  // Coupon state — the server re-validates everything again at order creation
  const [couponInput, setCouponInput] = useState('');
  const [couponChecking, setCouponChecking] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null); // /coupons/check response

  useEffect(() => {
    api
      .get(`/services/${slug}`)
      .then(({ data }) => {
        setService(data);
        // Start at the service's own minimum, not a blanket 1
        setQuantity(data?.allowQuantity ? Math.max(1, data.minQuantity || 1) : 1);
      })
      .catch(() => setService(null))
      .finally(() => setLoading(false));
  }, [slug]);

  // The server computes `payable` (Stripe enabled + fixed price + online
  // payment + valid amount) — the UI never guesses it from other flags
  const payable = service?.payable === true;
  const currency = service?.currency || 'usd';

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCouponChecking(true);
    setCouponError('');
    try {
      // Quantity included: a percent coupon on 3 units is not the same
      // preview as on 1, and the number shown here must be the one charged
      const { data } = await api.post('/coupons/check', {
        items: [{ serviceId: service._id, quantity }],
        code,
      });
      setAppliedCoupon(data);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(apiErrorMessage(err, t('coupon.checkError')));
    } finally {
      setCouponChecking(false);
    }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // No acceptance → no submission, no Stripe redirect, no success screen
    if (!agreed) {
      setError(t('form.agreeRequired'));
      return;
    }
    // Native `required` cannot express "tick at least one checkbox", so the
    // multiselect minimum is checked here (the server enforces it too).
    const missingMulti = (service.orderQuestions || []).find(
      (q) => q.type === 'multiselect' && q.required && !(answers[q.label] || []).length
    );
    if (missingMulti) {
      setError(t('form.multiRequired', { label: missingMulti.label }));
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const { data } = await api.post('/orders', {
        // The items[] shape, even for one service: one request format for the
        // whole store. The server still fills every legacy field.
        items: [
          {
            serviceId: service._id,
            quantity,
            // multiselect answers travel as an ARRAY of ticked options (the
            // server validates each and stores them joined); everything else
            // is one string.
            answers: (service.orderQuestions || []).map((q) => ({
              question: q.label,
              answer: q.type === 'multiselect' ? answers[q.label] || [] : answers[q.label] || '',
            })),
          },
        ],
        customerNote: note,
        // Only the CODE is sent — all amounts are computed server-side
        couponCode: appliedCoupon?.code || '',
        acceptedTerms: true,
        acceptedRefundPolicy: true,
      });
      if (data.checkoutUrl) {
        // Fixed-price service with online payment → straight to Stripe Checkout
        window.location.href = data.checkoutUrl;
        return;
      }
      setResult(data);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(apiErrorMessage(err, t('form.submitError')));
    } finally {
      setSubmitting(false);
    }
  };

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(copyOrderMessage(result.order));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable — the text is visible on screen anyway
    }
  };

  if (loading) return <Loader className="py-32" />;

  if (!service) {
    return (
      <div className="container-page py-20">
        <EmptyState
          icon="❓"
          title={t('form.notFound')}
          action={
            <LocaleLink to="/services" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('form.browseServices')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  if (!service.available) {
    return (
      <div className="container-page py-20">
        <EmptyState
          icon="⛔"
          title={t('form.unavailableTitle')}
          description={t('form.unavailableDescription')}
          action={
            <LocaleLink to="/services" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('form.browseServices')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  // Success screen (quote flow — Stripe flow redirects away before this)
  if (result) {
    // ticketCreated ⇒ discordTicketUrl is the order's own auto-opened channel,
    // so the copy shifts from "open a ticket" to "go to your ticket" and the
    // copy-paste helper is dropped (the ticket already carries the order details)
    const { order, discordTicketUrl, message, ticketCreated } = result;
    return (
      <div className="container-page py-16">
        <div className="mx-auto max-w-lg">
          <div className="card !border-gold/20 text-center sm:!p-10">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <CheckIcon className="h-8 w-8" />
            </div>
            <h1 className="mb-2 text-2xl font-black text-white">{t('success.received')}</h1>
            <p className="mb-1 text-sm text-neutral-400">{t('success.yourOrderNumber')}</p>
            <p className="mb-6 text-3xl font-black tracking-wide gold-text" dir="ltr">
              {order.orderNumber}
            </p>
            <p className="mb-6 text-sm leading-relaxed text-neutral-400">
              {ticketCreated ? t('success.ticketReadyInstructions') : t('success.ticketInstructions')}
            </p>

            {!ticketCreated && (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-coal px-4 py-3">
                <code className="truncate text-xs text-neutral-300">
                  {copyOrderMessage(order)}
                </code>
                <button
                  type="button"
                  onClick={copyMessage}
                  className="shrink-0 rounded-lg border border-gold/30 px-3 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10"
                >
                  {copied ? t('success.copied') : t('success.copy')}
                </button>
              </div>
            )}

            {/* Backend warnings (e.g. Stripe session failed → fell back to ticket
                flow) must stay visible even when the ticket button is shown */}
            {message && (
              <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
                {message}
              </p>
            )}
            {discordTicketUrl ? (
              <a
                href={discordTicketUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold w-full"
              >
                <DiscordIcon />
                {ticketCreated ? t('success.goToTicket') : t('success.openTicket')}
              </a>
            ) : (
              !message && (
                <p className="rounded-lg border border-gold/20 bg-gold/5 px-3 py-2 text-xs text-gold-light">
                  {t('success.noTicketUrl')}
                </p>
              )
            )}

            <LocaleLink
              to="/account/orders"
              className="mt-4 block text-sm font-bold text-gold hover:text-gold-light"
            >
              {t('success.trackOrders')}
            </LocaleLink>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page py-12">
      <nav className="mb-8 text-sm text-neutral-500">
        <LocaleLink to="/services" className="hover:text-gold">{t('form.breadcrumbServices')}</LocaleLink>
        <span className="mx-2">/</span>
        <LocaleLink to={`/services/${service.slug}`} className="hover:text-gold">{service.title}</LocaleLink>
        <span className="mx-2">/</span>
        <span className="text-neutral-300">{t('form.breadcrumbOrder')}</span>
      </nav>

      <div className="mx-auto grid max-w-4xl gap-8 lg:grid-cols-3">
        {/* Service summary */}
        <aside className="lg:order-2">
          <div className="card sticky top-24 !border-gold/15">
            <h2 className="mb-1 font-extrabold text-white">{service.title}</h2>
            {service.category?.name && (
              <p className="mb-4 text-xs text-gold">{service.category.name}</p>
            )}
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-neutral-400"><TagIcon /> {t('form.price')}</dt>
                <dd className="text-end font-black text-gold"><PriceTag service={service} /></dd>
              </div>
              {service.allowQuantity && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-neutral-400">{t('form.quantity')}</dt>
                  <dd>
                    <QuantityStepper
                      value={quantity}
                      onChange={setQuantity}
                      min={service.minQuantity}
                      max={service.maxQuantity}
                      size="sm"
                    />
                  </dd>
                </div>
              )}
              {service.deliveryTime && (
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-2 text-neutral-400"><ClockIcon /> {t('form.delivery')}</dt>
                  <dd className="font-bold text-white">{service.deliveryTime}</dd>
                </div>
              )}
            </dl>

            {/* Line preview for multi-quantity. Explicitly labelled as an
                estimate: the server computes the charged amount, and a coupon
                (below) changes it. */}
            {service.allowQuantity && quantity > 1 && service.displayFinalPrice > 0 && (
              <p className="mt-3 flex items-center justify-between rounded-lg border border-white/10 bg-coal px-3 py-2 text-xs">
                <span className="text-neutral-400">
                  {quantity} × {formatMoney(service.displayFinalPrice, currency)}
                </span>
                <span className="font-black text-gold" dir="ltr">
                  ≈ {formatMoney(service.displayFinalPrice * quantity, currency)}
                </span>
              </p>
            )}

            {/* Coupon — payable services only; validation is server-side */}
            {payable && (
              <div className="mt-4 border-t border-white/5 pt-4">
                <label className="label">{t('coupon.label')}</label>
                {appliedCoupon ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
                      <span className="text-sm font-black text-emerald-400" dir="ltr">
                        🎟 {appliedCoupon.code}
                      </span>
                      <button
                        type="button"
                        onClick={removeCoupon}
                        className="text-xs font-bold text-red-400 hover:text-red-300"
                      >
                        {t('coupon.remove')}
                      </button>
                    </div>
                    {appliedCoupon.message && (
                      <p className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-400">
                        {appliedCoupon.message}
                      </p>
                    )}
                    {/* Server-computed breakdown */}
                    <dl className="space-y-1.5 rounded-lg border border-white/10 bg-coal px-3 py-2.5 text-xs">
                      <div className="flex justify-between">
                        <dt className="text-neutral-400">{t('coupon.basePrice')}</dt>
                        <dd className="font-bold text-white" dir="ltr">
                          {formatMoney(appliedCoupon.pricing.basePrice, currency)}
                        </dd>
                      </div>
                      {appliedCoupon.pricing.serviceDiscountApplied && (
                        <div className="flex justify-between">
                          <dt className="text-neutral-400">
                            {t('coupon.offerDiscount', {
                              percent: appliedCoupon.pricing.serviceDiscountPercent,
                            })}
                          </dt>
                          <dd className="font-bold text-red-400" dir="ltr">
                            -{formatMoney(appliedCoupon.pricing.serviceDiscountAmount, currency)}
                          </dd>
                        </div>
                      )}
                      {appliedCoupon.pricing.couponApplied && (
                        <div className="flex justify-between">
                          <dt className="text-neutral-400">{t('coupon.couponDiscount')}</dt>
                          <dd className="font-bold text-red-400" dir="ltr">
                            -{formatMoney(appliedCoupon.pricing.couponDiscountAmount, currency)}
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between border-t border-white/10 pt-1.5">
                        <dt className="font-bold text-neutral-300">{t('coupon.totalDue')}</dt>
                        <dd className="font-black text-gold" dir="ltr">
                          {formatMoney(appliedCoupon.pricing.finalPrice, currency)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      className="input !py-2 text-sm"
                      dir="ltr"
                      placeholder="COUPON CODE"
                      value={couponInput}
                      onChange={(e) => {
                        setCouponInput(e.target.value);
                        setCouponError('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyCoupon();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={applyCoupon}
                      disabled={couponChecking || !couponInput.trim()}
                      className="shrink-0 rounded-lg border border-gold/30 px-3 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10 disabled:opacity-50"
                    >
                      {couponChecking ? '...' : t('coupon.apply')}
                    </button>
                  </div>
                )}
                {couponError && (
                  <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                    {couponError}
                  </p>
                )}
              </div>
            )}

            {payable ? (
              <p className="mt-4 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-400">
                {t('form.payableNote')}
              </p>
            ) : service.priceType === 'starts_from' ? (
              <p className="mt-4 rounded-lg border border-gold/15 bg-gold/5 px-3 py-2 text-xs leading-relaxed text-gold-light">
                {t('form.startsFromNote')}
              </p>
            ) : (
              <p className="mt-4 rounded-lg border border-gold/15 bg-gold/5 px-3 py-2 text-xs text-gold-light">
                {t('form.quoteNote')}
              </p>
            )}
          </div>
        </aside>

        {/* Order form */}
        <form onSubmit={handleSubmit} className="card space-y-5 lg:order-1 lg:col-span-2">
          <h1 className="text-xl font-black text-white">{t('form.detailsTitle')}</h1>

          {(service.orderQuestions || []).map((q) => (
            <div key={q.label}>
              {/* A select saved with no options (legacy admin data) degrades to
                  a free-text input — an empty radio grid is unanswerable */}
              {q.type === 'multiselect' && (q.options || []).length > 0 ? (
                /* Multi-choice → checkbox cards, same look as the radio cards
                   below. Native checkboxes cannot express "at least one is
                   required", so that rule is enforced by the server
                   (answer_required) and surfaced through the usual error path;
                   the legend still shows the asterisk so the customer knows. */
                <fieldset>
                  <legend className="label">
                    {q.label}
                    {q.required ? (
                      <span className="ms-1 text-red-400">*</span>
                    ) : (
                      <span className="ms-1.5 text-[11px] text-neutral-500">{t('form.optional')}</span>
                    )}
                    <span className="ms-1.5 text-[11px] text-neutral-500">{t('form.multiHint')}</span>
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(q.options || []).map((opt) => {
                      const picked = Array.isArray(answers[q.label]) ? answers[q.label] : [];
                      const checked = picked.includes(opt);
                      return (
                        <label
                          key={opt}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition ${
                            checked
                              ? 'border-gold/60 bg-gold/10 shadow-gold'
                              : 'border-white/10 bg-coal hover:border-gold/30'
                          }`}
                        >
                          <input
                            type="checkbox"
                            name={`order-q-${q.label}`}
                            value={opt}
                            checked={checked}
                            onChange={(e) =>
                              setAnswers((a) => {
                                const current = Array.isArray(a[q.label]) ? a[q.label] : [];
                                return {
                                  ...a,
                                  [q.label]: e.target.checked
                                    ? [...current, opt]
                                    : current.filter((v) => v !== opt),
                                };
                              })
                            }
                            className="h-4 w-4 shrink-0 rounded accent-gold"
                          />
                          <span
                            className={`text-sm leading-relaxed ${
                              checked ? 'font-bold text-gold-light' : 'text-neutral-300'
                            }`}
                          >
                            {opt}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ) : q.type === 'select' && (q.options || []).length > 0 ? (
                /* Single-choice option → radio cards: every select answer is
                   exactly one of the admin-defined options, validated again
                   server-side. Native radios keep arrow-key navigation and
                   required enforcement; the card highlights the chosen option. */
                <fieldset>
                  <legend className="label">
                    {q.label}
                    {q.required ? (
                      <span className="ms-1 text-red-400">*</span>
                    ) : (
                      <span className="ms-1.5 text-[11px] text-neutral-500">{t('form.optional')}</span>
                    )}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(q.options || []).map((opt) => {
                      const checked = (answers[q.label] || '') === opt;
                      return (
                        <label
                          key={opt}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition ${
                            checked
                              ? 'border-gold/60 bg-gold/10 shadow-gold'
                              : 'border-white/10 bg-coal hover:border-gold/30'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`order-q-${q.label}`}
                            value={opt}
                            required={q.required}
                            checked={checked}
                            onChange={() =>
                              setAnswers((a) => ({ ...a, [q.label]: opt }))
                            }
                            className="h-4 w-4 shrink-0 accent-gold"
                          />
                          <span
                            className={`text-sm leading-relaxed ${
                              checked ? 'font-bold text-gold-light' : 'text-neutral-300'
                            }`}
                          >
                            {opt}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ) : (
                <>
                  <label className="label">
                    {q.label}
                    {q.required && <span className="ms-1 text-red-400">*</span>}
                  </label>
                  {q.type === 'textarea' ? (
                    <textarea
                      className="input min-h-28"
                      required={q.required}
                      value={answers[q.label] || ''}
                      onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))}
                    />
                  ) : (
                    <input
                      type="text"
                      className="input"
                      required={q.required}
                      value={answers[q.label] || ''}
                      onChange={(e) => setAnswers((a) => ({ ...a, [q.label]: e.target.value }))}
                    />
                  )}
                </>
              )}
            </div>
          ))}

          <div>
            <label className="label">{t('form.noteLabel')}</label>
            <textarea
              className="input min-h-24"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('form.notePlaceholder')}
            />
          </div>

          {/* Policy acceptance — required before any order can be sent */}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gold/20 bg-gold/5 px-4 py-3.5">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                if (e.target.checked) setError('');
              }}
              className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-gold"
            />
            <span className="text-sm leading-relaxed text-neutral-300">
              {t('agree.prefix')}{' '}
              <LocaleLink
                to="/terms"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.terms')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink
                to="/refund-policy"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.refund')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink
                to="/privacy-policy"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.privacy')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink
                to="/acceptable-use-policy"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.acceptableUse')}
              </LocaleLink>
              {t('agree.comma')}{' '}
              <LocaleLink
                to="/support-policy"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.support')}
              </LocaleLink>{' '}
              {t('agree.and')}{' '}
              <LocaleLink
                to="/cookie-policy"
                target="_blank"
                className="font-bold text-gold underline underline-offset-4 hover:text-gold-light"
              >
                {t('agree.cookies')}
              </LocaleLink>{' '}
              {t('agree.suffix')}
            </span>
          </label>

          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
              {error}
            </p>
          )}

          <button type="submit" disabled={submitting || !agreed} className="btn-gold w-full">
            {submitting
              ? t('form.submitting')
              : payable
                ? t('form.submitPay')
                : service.priceType === 'quote'
                  ? t('form.submitQuote')
                  : service.priceType === 'starts_from'
                    ? t('form.submitStartsFrom')
                    : t('form.submit')}
          </button>
        </form>
      </div>
    </div>
  );
}
