import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import api from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { StatusBadge, useOrderStatusLabels } from '../../utils/orderStatus';
import { formatMoney } from '../../utils/money';
import { orderItemsLabel } from '../../utils/orderItems';
import { formatDate } from '../../lib/dates';
import { ArrowLeftIcon } from '../../components/icons';

export default function MyOrders() {
  const { t } = useTranslation('account');
  const { paymentLabel } = useOrderStatusLabels();
  const [orders, setOrders] = useState(null);

  useEffect(() => {
    api
      .get('/orders/my')
      .then(({ data }) => setOrders(data))
      .catch(() => setOrders([]));
  }, []);

  if (!orders) return <Loader className="py-32" />;

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-12">
        <div className="mx-auto max-w-3xl">
          <nav className="mb-4 text-sm text-neutral-500">
            <LocaleLink to="/account" className="hover:text-gold">{t('myAccount')}</LocaleLink>
            <span className="mx-2">/</span>
            <span className="text-neutral-300">{t('myOrders.title')}</span>
          </nav>
          <h1 className="mb-8 text-2xl font-black text-white">
            {t('myOrders.title')} <span className="gold-text">({orders.length})</span>
          </h1>

          {orders.length === 0 ? (
            <EmptyState
              icon="📋"
              title={t('myOrders.emptyTitle')}
              description={t('myOrders.emptyDescription')}
              action={
                <LocaleLink to="/services" className="btn-gold mt-2 px-6 py-2 text-sm">
                  {t('myOrders.browseServices')}
                </LocaleLink>
              }
            />
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <LocaleLink
                  key={order._id}
                  to={`/account/orders/${order._id}`}
                  className="card-premium group flex flex-wrap items-center gap-4 !p-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-gold" dir="ltr">{order.orderNumber}</span>
                      <StatusBadge status={order.status} />
                    </div>
                    <p className="mt-1.5 truncate text-sm font-bold text-neutral-200">
                      {orderItemsLabel(order)}
                    </p>
                    <p className="mt-1 text-xs text-neutral-500">
                      {formatDate(order.createdAt, {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                      })}
                      {' · '}{t('myOrders.payment')} {paymentLabel(order.paymentStatus)}
                      {order.amount > 0 && ` · ${formatMoney(order.amount, order.currency)}`}
                    </p>
                  </div>
                  <span className="flex items-center gap-1.5 text-sm font-bold text-gold">
                    {t('details')}
                    <ArrowLeftIcon className="h-3.5 w-3.5 transition group-hover:-translate-x-1 ltr:group-hover:translate-x-1" />
                  </span>
                </LocaleLink>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
