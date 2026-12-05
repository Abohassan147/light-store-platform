import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../i18n/LocaleLink';
import { useSettings } from '../context/SettingsContext';
import { DiscordIcon } from './icons';

const socialLabels = {
  discord: 'footer.social.discord',
  instagram: 'footer.social.instagram',
  twitter: 'footer.social.twitter',
  youtube: 'footer.social.youtube',
  tiktok: 'footer.social.tiktok',
};

const quickLinks = [
  { to: '/services', label: 'nav.services' },
  { to: '/categories', label: 'footer.links.categories' },
  { to: '/portfolio', label: 'footer.links.portfolio' },
  { to: '/contact', label: 'nav.contact' },
];

const policyLinks = [
  { to: '/terms', label: 'footer.policies.terms' },
  { to: '/refund-policy', label: 'footer.policies.refund' },
  { to: '/privacy-policy', label: 'footer.policies.privacy' },
  { to: '/acceptable-use-policy', label: 'footer.policies.acceptableUse' },
  { to: '/support-policy', label: 'footer.policies.support' },
  { to: '/cookie-policy', label: 'footer.policies.cookies' },
];

export default function Footer() {
  const { t } = useTranslation('common');
  const { settings } = useSettings();
  const socials = Object.entries(settings.socialLinks || {}).filter(
    ([key, url]) => socialLabels[key] && url
  );

  return (
    <footer className="relative mt-12 overflow-hidden">
      {/* Gold hairline + soft glow rising from the bottom */}
      <div className="h-px bg-gradient-to-l from-transparent via-gold/40 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-[radial-gradient(ellipse_60%_100%_at_50%_100%,rgba(212,175,55,0.06),transparent_70%)]" />

      <div className="relative bg-coal/40">
        <div className="container-page grid gap-8 py-9 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1.2fr_1fr]">
          <div>
            <LocaleLink to="/" className="inline-flex items-center gap-2.5">
              <span className="icon-tile h-9 w-9 rounded-xl text-base font-black">✦</span>
              <span className="flex flex-col leading-tight">
                <span className="text-xl font-black gold-text">{settings.siteName}</span>
                <span className="text-[10px] tracking-widest text-neutral-500">
                  {settings.subtitle}
                </span>
              </span>
            </LocaleLink>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-neutral-400">
              {t('footer.tagline')}
            </p>
            {settings.discordInviteUrl && (
              <a
                href={settings.discordInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-outline mt-4 px-4 py-2 text-sm"
              >
                <DiscordIcon className="h-4 w-4" />
                {t('footer.discordServer')}
              </a>
            )}
          </div>

          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-black tracking-wider text-white">
              <span className="h-px w-4 bg-gold/60" />
              {t('footer.quickLinksTitle')}
            </h4>
            <ul className="space-y-2 text-sm text-neutral-400">
              {quickLinks.map((l) => (
                <li key={l.to}>
                  <LocaleLink
                    to={l.to}
                    className="inline-block transition hover:text-gold rtl:hover:translate-x-[-2px] ltr:hover:translate-x-[2px]"
                  >
                    {t(l.label)}
                  </LocaleLink>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-black tracking-wider text-white">
              <span className="h-px w-4 bg-gold/60" />
              {t('footer.policiesTitle')}
            </h4>
            <ul className="grid gap-2 text-sm text-neutral-400 sm:grid-cols-2 sm:gap-x-4">
              {policyLinks.map((l) => (
                <li key={l.to}>
                  <LocaleLink
                    to={l.to}
                    className="inline-block transition hover:text-gold rtl:hover:translate-x-[-2px] ltr:hover:translate-x-[2px]"
                  >
                    {t(l.label)}
                  </LocaleLink>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-black tracking-wider text-white">
              <span className="h-px w-4 bg-gold/60" />
              {t('footer.followTitle')}
            </h4>
            {socials.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {socials.map(([key, url]) => (
                  <li key={key}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block rounded-lg border border-white/10 bg-night/60 px-3.5 py-1.5 text-xs font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold"
                    >
                      {t(socialLabels[key])}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-neutral-500">{t('footer.comingSoon')}</p>
            )}
            <p className="mt-4 text-xs leading-relaxed text-neutral-500">
              {t('footer.responseTime', {
                time: settings.responseTime || t('footer.responseTimeDefault'),
              })}
            </p>
          </div>
        </div>

        <div className="border-t border-white/5">
          <div className="container-page flex flex-col items-center justify-between gap-2 py-4 text-center text-xs text-neutral-500 sm:flex-row">
            <span>
              {settings.footerText ||
                t('footer.copyright', {
                  year: new Date().getFullYear(),
                  siteName: settings.siteName,
                })}
            </span>
            <span className="flex items-center gap-1.5">
              {t('footer.madeWith')} <span className="text-gold">✦</span> {settings.siteName}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
