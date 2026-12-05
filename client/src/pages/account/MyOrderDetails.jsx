import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import api from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import {
  StatusBadge,
  useOrderStatusLabels,
  copyOrderMessageLocalized,
  orderTicketUrl,
  OrderProgress,
} from '../../utils/orderStatus';
import { useSettings } from '../../context/SettingsContext';
import { formatMoney } from '../../utils/money';
import { orderItemsLabel } from '../../utils/orderItems';
import { formatDate } from '../../lib/dates';
import OrderItemsTable, { OrderItemAnswers } from '../../components/OrderItemsTable';
import OrderReviewPrompt from '../../components/reviews/OrderReviewPrompt';
import { DiscordIcon, ChatIcon } from '../../components/icons';
import { useChat } from '../../components/chat/ChatContext';

// Money on this page comes ONLY from order.pricing / order.amount — the
// legacy free-text serviceSnapshot.price is never shown to the customer.
// Price-type labels live in the account catalog (orderDetails.priceType.*).
const PRICE_TYPES = ['fixed', 'starts_from', 'quote'];

export default function MyOrderDetails() {
  const { t } = useTranslation('account');
  const { paymentLabel } = useOrderStatusLabels();
  const { id } = useParams();
  const { settings } = useSettings();
  const { openChat } = useChat();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');
  const [reopening, setReopening] = useState(false);
  const [reopenError, setReopenError] = useState('');
  const [reopenMessage, setReopenMessage] = useState('');

  // Retry is only offered for unpaid Stripe orders — the backend re-validates
  const canRetryPayment =
    order &&
    order.paymentProvider === 'stripe' &&
    ['pending', 'failed', 'cancelled'].includes(order.paymentStatus) &&
    ['pending_payment', 'payment_failed', 'cancelled'].includes(order.status);

  const retryPayment = async () => {
    setRetrying(true);
    setRetryError('');
    try {
      const { data } = await api.post(`/orders/${id}/retry-payment`);
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      setRetryError(t('orderDetails.payment.retryError'));
    } catch (err) {
      setRetryError(err.response?.data?.message || t('orderDetails.payment.retryError'));
    } finally {
      setRetrying(false);
    }
  };

  // Reopen is offered for auto-closed (abandoned) quotes and for closed
  // tickets on still-open quote/pending orders — the backend re-validates
  const canReopenTicket =
    order &&
    (order.status === 'abandoned' ||
      (order.ticketClosedAt && ['quote_requested', 'pending_payment'].includes(order.status)));

  const reopenTicket = async () => {
    setReopening(true);
    setReopenError('');
    setReopenMessage('');
    try {
      const { data } = await api.post(`/orders/${id}/reopen-ticket`);
      if (data.order) setOrder(data.order);
      setReopenMessage(data.message || t('orderDetails.reopen.success'));
    } catch (err) {
      setReopenError(err.response?.data?.message || t('orderDetails.reopen.error'));
    } finally {
      setReopening(false);
    }
  };

  useEffect(() => {
    api
      .get(`/orders/my/${id}`)
      .then(({ data }) => setOrder(data))
      .catch(() => setOrder(null))
      .finally(() => setLoading(false));
  }, [id]);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(copyOrderMessageLocalized(t, order));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable — text is visible on screen
    }
  };

  if (loading) return <Loader className="py-32" />;

  if (!order) {
    return (
      <div className="container-page py-20">
        <EmptyState
          icon="❓"
          title={t('orderDetails.notFoundTitle')}
          action={
            <LocaleLink to="/account/orders" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('myOrders.title')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  const priceType = PRICE_TYPES.includes(order.serviceSnapshot?.priceType)
    ? order.serviceSnapshot.priceType
    : 'quote';

  // Closed tickets have their Discord channel DELETED — never link to it.
  // orderTicketUrl falls back to the live settings ticket room instead.
  const ticketUrl = orderTicketUrl(order, settings);

  return (
    <div className="container-page py-12">
      <div className="mx-auto max-w-2xl">
        <nav className="mb-6 text-sm text-neutral-500">
          <LocaleLink to="/account/orders" className="hover:text-gold">{t('myOrders.title')}</LocaleLink>
          <span className="mx-2">/</span>
          <span className="text-neutral-300" dir="ltr">{order.orderNumber}</span>
        </nav>

        <div className="card space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-2xl font-black gold-text" dir="ltr">{order.orderNumber}</p>
              <p className="mt-1 text-sm text-neutral-400">{orderItemsLabel(order)}</p>
            </div>
            <StatusBadge status={order.status} />
          </div>

          {/* Order journey timeline */}
          {!['cancelled', 'refunded', 'abandoned'].includes(order.status) && (
            <div className="rounded-xl border border-white/5 bg-night/60 px-4 py-5">
              <OrderProgress status={order.status} />
            </div>
          )}

          {/* Delivered/completed → invite the buyer to rate, right where they
              land from "طلباتي" (the service page carries the same form) */}
          <OrderReviewPrompt order={order} />

          <dl className="grid gap-3 border-t border-white/5 pt-5 text-sm sm:grid-cols-2">
            <div className="flex justify-between sm:block">
              <dt className="text-neutral-500">{t('orderDetails.fields.paymentStatus')}</dt>
              <dd className="font-bold text-white sm:mt-1">
                {paymentLabel(order.paymentStatus)}
                {order.paidAt && (
                  <span className="ms-2 text-xs font-normal text-neutral-500">
                    ({formatDate(order.paidAt)})
                  </span>
                )}
              </dd>
            </div>
            {order.amount > 0 && (
              <div className="flex justify-between sm:block">
                <dt className="text-neutral-500">{t('orderDetails.fields.amount')}</dt>
                <dd className="font-bold text-gold sm:mt-1" dir="ltr">
                  {formatMoney(order.amount, order.currency)}
                  {order.pricing?.basePrice > order.pricing?.finalPrice && (
                    <span className="ms-2 text-xs font-normal text-neutral-500 line-through">
                      {formatMoney(order.pricing.basePrice, order.currency)}
                    </span>
                  )}
                </dd>
              </div>
            )}
            <div className="flex justify-between sm:block">
              <dt className="text-neutral-500">{t('orderDetails.fields.priceType')}</dt>
              <dd className="font-bold text-white sm:mt-1">
                {t(`orderDetails.priceType.${priceType}`)}
              </dd>
            </div>
            <div className="flex justify-between sm:block">
              <dt className="text-neutral-500">{t('orderDetails.fields.createdAt')}</dt>
              <dd className="font-bold text-white sm:mt-1">
                {formatDate(order.createdAt, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </dd>
            </div>
          </dl>

          {/* Note from the team, shown when the admin approved a price */}
          {order.priceNote && (
            <div className="rounded-xl border border-gold/15 bg-gold/5 px-4 py-3">
              <h3 className="mb-1 text-sm font-extrabold text-gold">{t('orderDetails.priceNote')}</h3>
              <p className="whitespace-pre-line text-sm text-neutral-300">{order.priceNote}</p>
            </div>
          )}

          {/* Discount breakdown — from the snapshot stored at creation time */}
          {order.pricing?.finalPrice > 0 &&
            (order.pricing.serviceDiscountAmount > 0 ||
              order.pricing.couponDiscountAmount > 0 ||
              order.pricing.manualDiscountAmount > 0) && (
              <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/5 px-4 py-3">
                <h3 className="mb-2 text-sm font-extrabold text-emerald-400">{t('orderDetails.discount.title')}</h3>
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-neutral-400">{t('orderDetails.discount.basePrice')}</dt>
                    <dd className="text-neutral-400 line-through" dir="ltr">
                      {formatMoney(order.pricing.basePrice, order.currency)}
                    </dd>
                  </div>
                  {order.pricing.serviceDiscountApplied && (
                    <div className="flex justify-between">
                      <dt className="text-neutral-400">
                        {t('orderDetails.discount.serviceDiscount', {
                          percent: order.pricing.serviceDiscountPercent,
                        })}
                      </dt>
                      <dd className="font-bold text-red-400" dir="ltr">
                        -{formatMoney(order.pricing.serviceDiscountAmount, order.currency)}
                      </dd>
                    </div>
                  )}
                  {order.coupon?.code && (
                    <div className="flex justify-between">
                      <dt className="text-neutral-400">
                        {t('orderDetails.discount.coupon')}{' '}
                        <span className="font-black text-white" dir="ltr">{order.coupon.code}</span>
                      </dt>
                      <dd className="font-bold text-red-400" dir="ltr">
                        -{formatMoney(order.coupon.discountAmount, order.currency)}
                      </dd>
                    </div>
                  )}
                  {order.pricing.manualDiscountAmount > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-neutral-400">{t('orderDetails.discount.manualDiscount')}</dt>
                      <dd className="font-bold text-red-400" dir="ltr">
                        -{formatMoney(order.pricing.manualDiscountAmount, order.currency)}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-white/10 pt-1.5">
                    <dt className="font-bold text-white">{t('orderDetails.discount.total')}</dt>
                    <dd className="font-black text-gold" dir="ltr">
                      {formatMoney(order.pricing.finalPrice, order.currency)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

          {/* Closed/abandoned ticket — one click brings it back (backend re-validates) */}
          {canReopenTicket && (
            <div className="border-t border-white/5 pt-5">
              <p className="mb-3 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-2.5 text-sm leading-relaxed text-orange-400">
                {t('orderDetails.reopen.notice')}
              </p>
              <button
                type="button"
                onClick={reopenTicket}
                disabled={reopening}
                className="btn-gold w-full"
              >
                {reopening ? t('orderDetails.reopen.reopening') : t('orderDetails.reopen.button')}
              </button>
              {reopenMessage && (
                <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                  {reopenMessage}
                </p>
              )}
              {reopenError && (
                <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {reopenError}
                </p>
              )}
            </div>
          )}

          {/* Unpaid Stripe order — clear status + safe retry (backend re-validates) */}
          {order.paymentProvider === 'stripe' && order.paymentStatus !== 'paid' && (
            <div className="border-t border-white/5 pt-5">
              {order.paymentStatus === 'pending' ? (
                <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm leading-relaxed text-amber-400">
                  {t('orderDetails.payment.pendingNotice')}
                </p>
              ) : (
                <p className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm leading-relaxed text-red-400">
                  {order.paymentStatus === 'cancelled'
                    ? t('orderDetails.payment.cancelledNotice')
                    : t('orderDetails.payment.failedNotice')}
                </p>
              )}
              {canRetryPayment && (
                <>
                  <button
                    type="button"
                    onClick={retryPayment}
                    disabled={retrying}
                    className="btn-gold w-full"
                  >
                    {retrying
                      ? t('orderDetails.payment.preparing')
                      : order.paymentStatus === 'pending'
                        ? t('orderDetails.payment.payNow')
                        : t('orderDetails.payment.retry')}
                  </button>
                  {retryError && (
                    <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                      {retryError}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          <OrderItemsTable order={order} />

          <OrderItemAnswers order={order} title={t('orderDetails.yourOrderDetails')} />

          {order.customerNote && (
            <div className="border-t border-white/5 pt-5">
              <h2 className="mb-2 font-extrabold text-white">{t('orderDetails.yourNotes')}</h2>
              <p className="whitespace-pre-line text-sm text-neutral-300">{order.customerNote}</p>
            </div>
          )}

          {order.policyAcceptance?.acceptedTerms && order.policyAcceptance?.acceptedRefundPolicy && (
            <div className="border-t border-white/5 pt-5">
              <p className="flex items-center gap-2 text-xs text-neutral-500">
                <span className="text-emerald-400">✔</span>
                {t('orderDetails.policyConsent')}
              </p>
            </div>
          )}

          {/* In-site order conversation — orders that got no Discord ticket */}
          {order.chatConversationId && (
            <div className="border-t border-white/5 pt-5">
              <h2 className="mb-3 font-extrabold text-white">{t('orderDetails.chat.title')}</h2>
              <p className="mb-3 text-xs leading-relaxed text-neutral-500">
                {t('orderDetails.chat.description')}
              </p>
              <button
                type="button"
                onClick={() => openChat(order.chatConversationId)}
                className="btn-gold w-full"
              >
                <ChatIcon />
                {t('orderDetails.chat.open')}
              </button>
            </div>
          )}

          <div className="border-t border-white/5 pt-5">
            <h2 className="mb-3 font-extrabold text-white">{t('orderDetails.help.title')}</h2>
            <p className="mb-3 text-xs leading-relaxed text-neutral-500">
              {t('orderDetails.help.description')}
            </p>
            <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-coal px-4 py-3">
              <code className="truncate text-xs text-neutral-300">
                {copyOrderMessageLocalized(t, order)}
              </code>
              <button
                type="button"
                onClick={copyMessage}
                className="shrink-0 rounded-lg border border-gold/30 px-3 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10"
              >
                {copied ? t('orderDetails.help.copied') : t('orderDetails.help.copy')}
              </button>
            </div>
            {ticketUrl && (
              <a
                href={ticketUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold w-full"
              >
                <DiscordIcon />
                {t('orderDetails.help.openTicket')}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
