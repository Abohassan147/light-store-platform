import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useUser } from '../context/UserContext';
import Seo from './Seo';
import { noindexSeo } from '../lib/seo';
import Loader from './Loader';
import { DiscordIcon, GoogleIcon } from './icons';

// Guards customer pages: shows a login prompt (Discord or Google) instead of
// the page when the visitor is not logged in.
export default function RequireUser({ children }) {
  const { t } = useTranslation('common');
  const { user, loading, loginWithDiscord, loginWithGoogle } = useUser();
  const location = useLocation();

  // Every customer-gated page is private — keep it out of the index regardless
  // of the auth state below.
  const seoGuard = <Seo seo={noindexSeo(location.pathname)} />;

  if (loading) return <Loader className="py-32" />;

  if (!user) {
    return (
      <div className="container-page flex flex-col items-center gap-4 py-32 text-center">
        {seoGuard}
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-gold/20 bg-gold/5 text-gold">
          <DiscordIcon className="h-8 w-8" />
        </div>
        <h1 className="text-2xl font-extrabold text-white">{t('auth.loginTitle')}</h1>
        <p className="max-w-md text-neutral-400">{t('auth.loginMessage')}</p>
        <button
          type="button"
          onClick={() => loginWithDiscord(location.pathname)}
          className="btn-gold px-8"
        >
          <DiscordIcon />
          {t('auth.loginWithDiscord')}
        </button>
        <button
          type="button"
          onClick={() => loginWithGoogle(location.pathname)}
          className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-8 py-2.5 font-bold text-neutral-300 transition hover:border-white/25 hover:text-white"
        >
          <GoogleIcon />
          {t('auth.loginWithGoogle')}
        </button>
      </div>
    );
  }

  return (
    <>
      {seoGuard}
      {children}
    </>
  );
}
