import { Outlet, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import Navbar from './Navbar';
import Footer from './Footer';
import TopTicker from './home/TopTicker';
import { useSettings } from '../context/SettingsContext';
import Loader from './Loader';
import { ToastProvider } from './ToastProvider';
import { ChatProvider } from './chat/ChatContext';
import ChatWidget from './chat/ChatWidget';

/* Admin-selected visibility level → fixed image opacity. Static class strings
   (never composed at runtime) so Tailwind keeps them, and admin input can only
   ever pick one of these three looks. */
const BG_INTENSITY_CLASS = {
  light: 'opacity-[0.10]',
  medium: 'opacity-[0.18]',
  strong: 'opacity-[0.28]',
};

/* Site-wide background image behind every storefront page (admin-managed,
   S3). Fixed and inert: pointer-events-none + aria-hidden mean it can never
   intercept a click or reach screen readers, and -z-10 keeps it behind all
   content while still covering the theme's black canvas. The image renders
   object-cover at a low opacity with a dark gradient on top, so text and
   cards keep their contrast exactly as before. No URL → nothing renders and
   the plain black theme background shows through unchanged. */
function SiteBackground({ url, intensity }) {
  if (!url) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 select-none overflow-hidden">
      <img
        src={url}
        alt=""
        draggable="false"
        className={`h-full w-full object-cover ${
          BG_INTENSITY_CLASS[intensity] || BG_INTENSITY_CLASS.light
        }`}
      />
      {/* Extra darkening toward the top and bottom keeps the navbar and
          footer areas as calm as the plain theme */}
      <div className="absolute inset-0 bg-gradient-to-b from-night/80 via-transparent to-night/85" />
    </div>
  );
}

// Public layout: navbar + footer + maintenance gate. Admin routes live outside it.
export default function Layout() {
  const { t } = useTranslation('common');
  const { settings, loading } = useSettings();
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  if (loading) return <Loader className="min-h-screen" />;

  if (settings.maintenanceMode) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <SiteBackground
          url={settings.backgroundImageUrl}
          intensity={settings.backgroundIntensity}
        />
        <span className="text-4xl font-black gold-text">{settings.siteName}</span>
        <h1 className="text-2xl font-extrabold text-white">{t('maintenance.title')}</h1>
        <p className="max-w-md text-neutral-400">{t('maintenance.message')}</p>
        {settings.discordInviteUrl && (
          <a
            href={settings.discordInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-gold mt-2"
          >
            {t('maintenance.discordCta')}
          </a>
        )}
      </div>
    );
  }

  return (
    // The storefront gets its own ToastProvider (the admin panel mounts a
    // second one in AdminLayout). useToast already no-ops without a provider,
    // so nothing that previously rendered without one changes.
    <ToastProvider>
      <ChatProvider>
        <div className="flex min-h-screen flex-col">
          <SiteBackground
            url={settings.backgroundImageUrl}
            intensity={settings.backgroundIntensity}
          />
          {/* Admin-managed announcement strip — homepage only (either locale),
              above the header. Trailing slash tolerated: the server 301s
              '/en/' in production, but the dev server serves it directly. */}
          {['/', '/en', '/en/'].includes(pathname) && <TopTicker />}
          <Navbar />
          <main className="flex-1">
            <Outlet />
          </main>
          <Footer />
          {/* Floating in-site chat (logged-in customers) */}
          <ChatWidget />
        </div>
      </ChatProvider>
    </ToastProvider>
  );
}
