import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import Loader from '../components/Loader';
import { CheckIcon } from '../components/icons';
import { LocaleLink } from '../i18n/LocaleLink';

// Reaching this page does NOT mean the payment succeeded — the order is only
// marked paid by the verified Stripe webhook. This page just polls and shows
// whatever the backend says.
export default function OrderSuccess() {
  const { id } = useParams();
  const { t } = useTranslation('orders');
  const [order, setOrder] = useState(null);
  const [failed, setFailed] = useState(false);
  const attempts = useRef(0);

  useEffect(() => {
    let timer;
    const check = async () => {
      try {
        const { data } = await api.get(`/orders/my/${id}`);
        setOrder(data);
        // Poll while the webhook confirms the payment — stops on paid/failed/cancelled
        if (data.paymentStatus === 'pending' && attempts.current < 20) {
          attempts.current += 1;
          timer = setTimeout(check, 3000);
        }
      } catch {
        setFailed(true);
      }
    };
    check();
    return () => clearTimeout(timer);
  }, [id]);

  if (failed) {
    return (
      <div className="container-page py-32 text-center">
        <p className="text-neutral-400">{t('payment.loadError')}</p>
        <LocaleLink to="/account/orders" className="btn-gold mt-4 inline-flex px-6">{t('payment.myOrders')}</LocaleLink>
      </div>
    );
  }

  if (!order) return <Loader className="py-32" />;

  const paid = order.paymentStatus === 'paid';
  const failedPayment = ['failed', 'cancelled'].includes(order.paymentStatus);

  return (
    <div className="container-page py-16">
      <div className="mx-auto max-w-lg">
        <div className="card !border-gold/20 text-center sm:!p-10">
          {paid ? (
            <>
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <CheckIcon className="h-8 w-8" />
              </div>
              <h1 className="mb-2 text-2xl font-black text-white">{t('payment.paidTitle')}</h1>
              <p className="mb-1 text-sm text-neutral-400">{t('payment.orderNumber')}</p>
              <p className="mb-6 text-3xl font-black gold-text" dir="ltr">{order.orderNumber}</p>
              <p className="mb-6 text-sm leading-relaxed text-neutral-400">
                {t('payment.paidBody')}
              </p>
            </>
          ) : failedPayment ? (
            <>
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/10 text-3xl">
                ✖
              </div>
              <h1 className="mb-2 text-2xl font-black text-white">
                {order.paymentStatus === 'cancelled' ? t('payment.cancelledTitle') : t('payment.failedTitle')}
              </h1>
              <p className="mb-1 text-sm text-neutral-400">{t('payment.orderNumber')}</p>
              <p className="mb-6 text-3xl font-black gold-text" dir="ltr">{order.orderNumber}</p>
              <p className="mb-6 text-sm leading-relaxed text-neutral-400">
                {t('payment.failedBody')}
              </p>
            </>
          ) : (
            <>
              <div className="mx-auto mb-4 h-14 w-14 animate-spin rounded-full border-2 border-gold/20 border-t-gold" />
              <h1 className="mb-2 text-2xl font-black text-white">{t('payment.waitingTitle')}</h1>
              <p className="mb-1 text-sm text-neutral-400">{t('payment.orderNumber')}</p>
              <p className="mb-6 text-3xl font-black gold-text" dir="ltr">{order.orderNumber}</p>
              <p className="mb-4 text-sm leading-relaxed text-neutral-400">
                {t('payment.waitingBody')}
              </p>
              <p className="mb-6 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-400">
                {t('payment.waitingHint')}
              </p>
            </>
          )}
          <LocaleLink to={`/account/orders/${order._id}`} className="btn-gold w-full">
            {t('payment.orderDetails')}
          </LocaleLink>
          <LocaleLink
            to="/account/orders"
            className="mt-3 block text-sm font-bold text-gold hover:text-gold-light"
          >
            {t('payment.allOrders')}
          </LocaleLink>
        </div>
      </div>
    </div>
  );
}
