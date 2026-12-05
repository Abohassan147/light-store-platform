import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import Loader from '../components/Loader';
import { DiscordIcon } from '../components/icons';
import { LocaleLink } from '../i18n/LocaleLink';
import { orderTicketUrl } from '../utils/orderStatus';
import { useSettings } from '../context/SettingsContext';

export default function OrderCancel() {
  const { id } = useParams();
  const { t } = useTranslation('orders');
  const { settings } = useSettings();
  const [order, setOrder] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get(`/orders/my/${id}`)
      .then(({ data }) => setOrder(data))
      .catch(() => setFailed(true));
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

  // Closed tickets have their Discord channel DELETED — never link to it.
  // orderTicketUrl falls back to the live settings ticket room instead.
  const ticketUrl = orderTicketUrl(order, settings);

  return (
    <div className="container-page py-16">
      <div className="mx-auto max-w-lg">
        <div className="card !border-gold/20 text-center sm:!p-10">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-3xl">
            ⏸️
          </div>
          <h1 className="mb-2 text-2xl font-black text-white">{t('payment.cancelTitle')}</h1>
          <p className="mb-1 text-sm text-neutral-400">{t('payment.orderNumber')}</p>
          <p className="mb-6 text-3xl font-black gold-text" dir="ltr">{order.orderNumber}</p>
          <p className="mb-6 text-sm leading-relaxed text-neutral-400">
            {t('payment.cancelBody')}
          </p>
          {ticketUrl && (
            <a
              href={ticketUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-gold mb-3 w-full"
            >
              <DiscordIcon />
              {t('payment.openTicket')}
            </a>
          )}
          <LocaleLink to="/account/orders" className="btn-outline w-full">
            {t('payment.myOrders')}
          </LocaleLink>
        </div>
      </div>
    </div>
  );
}
