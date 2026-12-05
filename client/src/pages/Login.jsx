import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLocaleNavigate } from '../i18n/LocaleLink';
import { useUser } from '../context/UserContext';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { noindexSeo } from '../lib/seo';
import { safeReturnTo } from '../lib/safeRedirect';
import Loader from '../components/Loader';
import { DiscordIcon, GoogleIcon, SparklesIcon } from '../components/icons';

// Dedicated login page: the navbar login button lands here, and OAuth entry
// keeps the visitor's original page via ?returnTo=<path> (validated server-side
// as a local path — see routes/auth.js).
export default function Login() {
  const { t } = useTranslation('account');
  const { user, loading, loginWithDiscord, loginWithGoogle } = useUser();
  const { settings } = useSettings();
  const navigate = useLocaleNavigate();
  const [searchParams] = useSearchParams();

  // Only ever a local path: anything else falls back to the homepage. The
  // inline check this replaces let a backslash through (`/\evil.com` starts
  // with '/' and not with '//'), which a URL parser reads as protocol-relative
  // — see lib/safeRedirect.js, and keep it in sync with the server copy.
  const returnTo = safeReturnTo(searchParams.get('returnTo'));

  // Already signed in → nothing to do here
  useEffect(() => {
    if (!loading && user) navigate(returnTo === '/login' ? '/account' : returnTo, { replace: true });
  }, [loading, user, navigate, returnTo]);

  if (loading || user) return <Loader className="py-32" />;

  return (
    <div className="relative">
      <Seo
        seo={noindexSeo(
          '/login',
          t('login.seoTitle', { siteName: settings.siteName || 'LIGHT STORE' })
        )}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative flex justify-center py-16 sm:py-24">
        <div className="card-premium w-full max-w-md !border-gold/15 text-center">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-gold/20 bg-gold/5 text-gold">
            <SparklesIcon className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-black text-white">{t('login.title')}</h1>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-neutral-400">
            {t('login.subtitle')}
          </p>

          <div className="mt-7 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => loginWithDiscord(returnTo)}
              className="btn-gold w-full py-3"
            >
              <DiscordIcon className="h-5 w-5" />
              {t('login.withDiscord')}
            </button>
            <button
              type="button"
              onClick={() => loginWithGoogle(returnTo)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 py-3 font-bold text-neutral-200 transition hover:border-white/25 hover:text-white"
            >
              <GoogleIcon className="h-5 w-5" />
              {t('login.withGoogle')}
            </button>
          </div>

          <p className="mt-6 text-xs leading-relaxed text-neutral-500">
            {t('login.autoCreate')}
          </p>
        </div>
      </div>
    </div>
  );
}
