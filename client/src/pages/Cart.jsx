import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api, { apiErrorMessage } from '../api/axios';
import Seo from '../components/Seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import QuantityStepper from '../components/QuantityStepper';
import { useCart } from '../context/CartContext';
import { useUser } from '../context/UserContext';
import { toPreviewItems } from '../lib/cart';
import {
  cartBlockerText,
  cartLineIssueText,
  removedReasonText,
  couponMessageText,
} from '../lib/cartBlockers';
import { formatMoney } from '../utils/money';
import { DiscordIcon } from '../components/icons';
import { LocaleLink, useLocaleNavigate } from '../i18n/LocaleLink';

/* The cart.

   Every number on this page comes from POST /api/cart/preview — the browser
   holds ids and quantities, the server prices them. That is also where the
   abuse limits surface: `blockers[]` turns what would otherwise be a surprise
   429 at checkout into an explanation the customer can act on. */
export default function Cart() {
  const { t } = useTranslation('cart');
  const cart = useCart();
  const { user, loginWithDiscord } = useUser();
  const navigate = useLocaleNavigate();

  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [couponCode, setCouponCode] = useState('');

  // Guards against an out-of-order response overwriting a newer one when the
  // customer clicks the stepper faster than the network answers
  const requestId = useRef(0);
  const itemsKey = JSON.stringify(toPreviewItems(cart.items));

  useEffect(() => {
    if (!cart.items.length) {
      setPreview(null);
      return undefined;
    }
    // Anonymous visitors may BUILD a cart; pricing it needs a session
    if (!user) {
      setPreview(null);
      return undefined;
    }

    const mine = ++requestId.current;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .post('/cart/preview', { items: JSON.parse(itemsKey), couponCode })
        .then(({ data }) => {
          if (mine !== requestId.current) return;
          setPreview(data);
          setError('');
          // A service that disappeared or stopped being payable is dropped
          // from the stored cart too, so it cannot keep blocking checkout
          for (const gone of data.removed || []) cart.remove(gone.serviceId);
        })
        .catch((err) => {
          if (mine !== requestId.current) return;
          setError(apiErrorMessage(err, t('previewError')));
        })
        .finally(() => {
          if (mine === requestId.current) setLoading(false);
        });
    }, 350);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, couponCode, user]);

  const currency = preview?.pricing?.currency || 'usd';

  if (!cart.items.length) {
    return (
      <div className="container-page py-16">
        <Seo title={t('seoTitle')} noindex />
        <EmptyState
          title={t('empty.title')}
          description={t('empty.description')}
          action={
            <LocaleLink to="/services" className="btn-gold">
              {t('empty.browse')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page py-10">
      <Seo title={t('seoTitle')} noindex />
      <h1 className="mb-6 text-2xl font-black text-white">
        {t('heading')}
        <span className="ms-2 text-sm font-normal text-neutral-500">
          {t('servicesCount', { count: cart.count })} · {t('unitsCount', { count: cart.totalUnits })}
        </span>
      </h1>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Lines */}
        <div className="space-y-3 lg:col-span-2">
          {cart.items.map((item) => {
            const priced = preview?.items?.find((p) => p.serviceId === item.serviceId);
            return (
              <div key={item.serviceId} className="card flex flex-wrap items-center gap-4 !p-4">
                {item.image ? (
                  <img
                    src={item.image}
                    alt=""
                    className="h-16 w-16 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-night text-2xl">
                    🛒
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <LocaleLink
                    to={`/services/${item.slug}`}
                    className="truncate font-bold text-neutral-100 hover:text-gold"
                  >
                    {priced?.title || item.title}
                  </LocaleLink>
                  {priced && (
                    <p className="mt-0.5 text-xs text-neutral-500" dir="ltr">
                      {formatMoney(priced.unitPrice, currency)}
                      {priced.unitPrice < priced.unitBasePrice && (
                        <span className="ms-1.5 line-through">
                          {formatMoney(priced.unitBasePrice, currency)}
                        </span>
                      )}
                    </p>
                  )}
                  {priced?.issue && (
                    <p className="mt-1 text-xs text-red-400">{cartLineIssueText(priced, t)}</p>
                  )}
                </div>

                <QuantityStepper
                  value={item.quantity}
                  onChange={(q) => cart.setQuantity(item.serviceId, q)}
                  min={priced?.allowQuantity ? priced.minQuantity : 1}
                  max={priced?.allowQuantity ? priced.maxQuantity : 1}
                  size="sm"
                />

                <div className="w-24 text-end">
                  <p className="font-black text-gold" dir="ltr">
                    {priced ? formatMoney(priced.lineTotal, currency) : '—'}
                  </p>
                  <button
                    type="button"
                    onClick={() => cart.remove(item.serviceId)}
                    className="mt-0.5 text-xs text-neutral-500 hover:text-red-400"
                  >
                    {t('remove')}
                  </button>
                </div>
              </div>
            );
          })}

          {preview?.removed?.map((gone) => (
            <p key={gone.serviceId} className="alert-warn text-sm">
              {t('removedLine', { reason: removedReasonText(gone, t) })}
            </p>
          ))}
        </div>

        {/* Summary */}
        <aside>
          <div className="card sticky top-24 !border-gold/15 space-y-4">
            <h2 className="font-extrabold text-white">{t('summary.title')}</h2>

            {!user ? (
              <>
                <p className="text-sm leading-relaxed text-neutral-400">
                  {t('summary.loginPrompt')}
                </p>
                <button
                  type="button"
                  onClick={() => loginWithDiscord('/cart')}
                  className="btn-gold w-full"
                >
                  <DiscordIcon />
                  {t('summary.loginWithDiscord')}
                </button>
              </>
            ) : loading && !preview ? (
              <Loader />
            ) : error ? (
              <p className="alert-error text-sm">{error}</p>
            ) : preview?.pricing ? (
              <>
                {/* Coupon — validated and applied entirely server-side */}
                <div>
                  <label className="label">{t('coupon.label')}</label>
                  {couponCode ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
                      <span className="text-sm font-black text-emerald-400" dir="ltr">
                        🎟 {couponCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCouponCode('');
                          setCouponInput('');
                        }}
                        className="text-xs font-bold text-red-400 hover:text-red-300"
                      >
                        {t('coupon.remove')}
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        className="input"
                        dir="ltr"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value)}
                        placeholder="CODE"
                      />
                      <button
                        type="button"
                        className="btn-outline shrink-0 px-4"
                        onClick={() => setCouponCode(couponInput.trim())}
                        disabled={!couponInput.trim()}
                      >
                        {t('coupon.apply')}
                      </button>
                    </div>
                  )}
                  {preview.coupon && !preview.coupon.valid &&
                    (preview.coupon.message || preview.coupon.errorCode) && (
                      <p className="mt-1.5 text-xs text-red-400">
                        {couponMessageText(preview.coupon, t)}
                      </p>
                    )}
                  {preview.coupon?.valid &&
                    (preview.coupon.message || preview.coupon.errorCode) && (
                      <p className="mt-1.5 text-xs text-amber-400">
                        {couponMessageText(preview.coupon, t)}
                      </p>
                    )}
                  {preview.coupon?.valid && preview.coupon.appliedTo?.length > 0 &&
                    preview.coupon.appliedTo.length < preview.items.length && (
                      <p className="mt-1.5 text-xs text-neutral-500">
                        {t('coupon.partial', { count: preview.coupon.appliedTo.length })}
                      </p>
                    )}
                </div>

                <dl className="space-y-1.5 border-t border-white/5 pt-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-neutral-400">{t('summary.subtotal')}</dt>
                    <dd className="text-neutral-200" dir="ltr">
                      {formatMoney(preview.pricing.basePrice, currency)}
                    </dd>
                  </div>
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

                {/* The abuse limits, explained instead of enforced by surprise */}
                {preview.blockers?.map((b) => (
                  <p key={b.code + b.message} className="alert-warn text-xs leading-relaxed">
                    {cartBlockerText(b, t)}
                  </p>
                ))}

                <button
                  type="button"
                  className="btn-gold w-full"
                  disabled={!preview.canCheckout || loading}
                  onClick={() => navigate('/cart/checkout', { state: { couponCode } })}
                >
                  {t('summary.checkout')}
                </button>
                {preview.blockers?.some((b) => b.code === 'pending_orders') && (
                  <LocaleLink to="/account/orders" className="block text-center text-xs text-gold">
                    {t('summary.viewUnpaidOrders')}
                  </LocaleLink>
                )}
              </>
            ) : (
              <Loader />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
