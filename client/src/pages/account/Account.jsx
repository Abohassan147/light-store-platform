import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import { useUser } from '../../context/UserContext';
import { useSettings } from '../../context/SettingsContext';
import api from '../../api/axios';
import { userAvatarUrl } from '../../lib/avatar';
import { useToast } from '../../components/ToastProvider';
import {
  DiscordIcon,
  GoogleIcon,
  SparklesIcon,
  TicketIcon,
  ArrowLeftIcon,
} from '../../components/icons';
import { StatusBadge } from '../../utils/orderStatus';

// Feedback for the ?link= query param set by the OAuth link-mode callbacks
const LINK_MESSAGES = {
  discord_ok: { type: 'success', key: 'linkResult.discord_ok' },
  google_ok: { type: 'success', key: 'linkResult.google_ok' },
  discord_taken: { type: 'error', key: 'linkResult.discord_taken' },
  google_taken: { type: 'error', key: 'linkResult.google_taken' },
  discord_failed: { type: 'error', key: 'linkResult.discord_failed' },
  google_failed: { type: 'error', key: 'linkResult.google_failed' },
};

export default function Account() {
  const { t } = useTranslation('account');
  const { user, logout, linkProvider, refresh } = useUser();
  const { settings } = useSettings();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState(null);

  useEffect(() => {
    api
      .get('/orders/my')
      .then(({ data }) => setOrders(data))
      .catch(() => setOrders([]));
  }, []);

  // Surface the link-mode result once, then clean the URL and re-fetch the
  // session so hasDiscord/hasGoogle update without a manual reload
  useEffect(() => {
    const result = searchParams.get('link');
    if (!result) return;
    const msg = LINK_MESSAGES[result];
    if (msg) toast[msg.type](t(msg.key));
    if (result.endsWith('_ok')) refresh();
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const avatar = userAvatarUrl(user, 128);

  const activeOrders = (orders || []).filter((o) =>
    ['quote_requested', 'pending_payment', 'paid', 'in_progress', 'delivered'].includes(o.status)
  );
  const latestOrder = (orders || [])[0];

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-12">
        <div className="mx-auto max-w-4xl">
          {/* Profile banner */}
          <div className="card-premium relative mb-6 overflow-hidden !border-gold/15">
            <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-40" />
            <div className="relative flex flex-col items-center gap-5 py-4 text-center sm:flex-row sm:text-start">
              <div className="relative">
                <img
                  src={avatar}
                  alt=""
                  className="h-24 w-24 rounded-full border-2 border-gold/40 shadow-gold"
                />
                <span className="absolute -bottom-1 -end-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-night bg-gradient-to-l from-gold-dark to-gold text-night">
                  {user.hasDiscord ? (
                    <DiscordIcon className="h-3.5 w-3.5" />
                  ) : (
                    <GoogleIcon className="h-3.5 w-3.5" />
                  )}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl font-black text-white">
                  {user.globalName || user.username}
                </h1>
                <p className="mt-0.5 text-sm text-neutral-500" dir="ltr">@{user.username}</p>
                {user.email && (
                  <p className="mt-0.5 text-xs text-neutral-500" dir="ltr">{user.email}</p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-center gap-2">
                <span className="badge border border-gold/25 bg-gold/5 text-gold">
                  <SparklesIcon className="h-3.5 w-3.5" />
                  {t('customerBadge', { siteName: settings.siteName || 'LIGHT STORE' })}
                </span>
                {orders !== null && (
                  <span className="text-xs text-neutral-500">
                    {orders.length > 0
                      ? t('ordersSummary', { count: orders.length, active: activeOrders.length })
                      : t('noOrdersYet')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Linked providers — Google-first customers are nudged to link
              Discord (restores tickets/roles); Discord customers may link
              Google as an alternate login */}
          <div className="card mb-6 !p-5">
            <p className="mb-3 font-extrabold text-white">{t('providers.title')}</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              {user.hasDiscord ? (
                <span className="badge border border-gold/25 bg-gold/5 text-gold">
                  <DiscordIcon className="h-3.5 w-3.5" />
                  {t('providers.discordLinked')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => linkProvider('discord')}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-gold/30 px-4 py-2 text-sm font-bold text-gold transition hover:bg-gold/10"
                >
                  <DiscordIcon className="h-4 w-4" />
                  {t('providers.linkDiscord')}
                </button>
              )}
              {user.hasGoogle ? (
                <span className="badge border border-white/15 bg-white/5 text-neutral-300">
                  <GoogleIcon className="h-3.5 w-3.5" />
                  {t('providers.googleLinked')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => linkProvider('google')}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-bold text-neutral-300 transition hover:border-white/25 hover:text-white"
                >
                  <GoogleIcon className="h-4 w-4" />
                  {t('providers.linkGoogle')}
                </button>
              )}
            </div>
            {!user.hasDiscord && (
              <p className="mt-3 text-xs text-neutral-500">
                {t('providers.discordHint')}
              </p>
            )}
          </div>

          {/* Admin entry — only rendered for admin accounts; the backend
              re-checks every admin request regardless */}
          {user.isAdmin && (
            <LocaleLink
              to="/admin"
              className="card-premium group mb-6 flex items-center gap-4 !border-gold/25 !p-5"
            >
              <span className="icon-tile h-12 w-12 shrink-0 text-xl group-hover:scale-110">⚙</span>
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-gold">{t('adminPanel.title')}</p>
                <p className="text-xs text-neutral-500">{t('adminPanel.description')}</p>
              </div>
              <ArrowLeftIcon className="ms-auto h-4 w-4 shrink-0 text-gold transition group-hover:-translate-x-1 ltr:group-hover:translate-x-1" />
            </LocaleLink>
          )}

          {/* Quick actions */}
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <LocaleLink to="/account/orders" className="card-premium group flex items-center gap-4 !p-5">
              <span className="icon-tile h-12 w-12 shrink-0 group-hover:scale-110">
                <TicketIcon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="font-extrabold text-white group-hover:text-gold-light">{t('quickActions.orders')}</p>
                <p className="text-xs text-neutral-500">{t('quickActions.ordersDesc')}</p>
              </div>
              <ArrowLeftIcon className="ms-auto h-4 w-4 shrink-0 text-neutral-600 transition group-hover:-translate-x-1 group-hover:text-gold ltr:group-hover:translate-x-1" />
            </LocaleLink>
            <LocaleLink to="/services" className="card-premium group flex items-center gap-4 !p-5">
              <span className="icon-tile h-12 w-12 shrink-0 group-hover:scale-110">
                <SparklesIcon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="font-extrabold text-white group-hover:text-gold-light">{t('quickActions.services')}</p>
                <p className="text-xs text-neutral-500">{t('quickActions.servicesDesc')}</p>
              </div>
              <ArrowLeftIcon className="ms-auto h-4 w-4 shrink-0 text-neutral-600 transition group-hover:-translate-x-1 group-hover:text-gold ltr:group-hover:translate-x-1" />
            </LocaleLink>
            <LocaleLink to="/contact" className="card-premium group flex items-center gap-4 !p-5">
              <span className="icon-tile h-12 w-12 shrink-0 group-hover:scale-110">
                <DiscordIcon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="font-extrabold text-white group-hover:text-gold-light">{t('quickActions.support')}</p>
                <p className="text-xs text-neutral-500">{t('quickActions.supportDesc')}</p>
              </div>
              <ArrowLeftIcon className="ms-auto h-4 w-4 shrink-0 text-neutral-600 transition group-hover:-translate-x-1 group-hover:text-gold ltr:group-hover:translate-x-1" />
            </LocaleLink>
          </div>

          {/* Latest order snapshot */}
          {latestOrder && (
            <LocaleLink
              to={`/account/orders/${latestOrder._id}`}
              className="card-premium group mb-6 flex flex-wrap items-center gap-4 !p-5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-neutral-500">{t('latestOrder')}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-black text-gold" dir="ltr">{latestOrder.orderNumber}</span>
                  <StatusBadge status={latestOrder.status} />
                </div>
                <p className="mt-1 truncate text-sm text-neutral-300">
                  {latestOrder.serviceSnapshot?.title}
                </p>
              </div>
              <span className="flex items-center gap-1.5 text-sm font-bold text-gold">
                {t('details')}
                <ArrowLeftIcon className="h-3.5 w-3.5 transition group-hover:-translate-x-1 ltr:group-hover:translate-x-1" />
              </span>
            </LocaleLink>
          )}

          <div className="text-center">
            <button
              type="button"
              onClick={logout}
              className="rounded-xl border border-red-500/30 px-8 py-2.5 text-sm font-bold text-red-400 transition hover:bg-red-500/10"
            >
              {t('logout')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
