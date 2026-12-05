import { Trans, useTranslation } from 'react-i18next';
import { useSettings } from '../context/SettingsContext';
import { useUser } from '../context/UserContext';
import { useChat } from '../components/chat/ChatContext';
import Seo from '../components/Seo';
import { contactSeo } from '../lib/seo';
import { useLocalePath } from '../i18n/LocaleLink';
import {
  DiscordIcon,
  ExternalIcon,
  WhatsAppIcon,
  TicketIcon,
  ChatIcon,
  BoltIcon,
  SparklesIcon,
} from '../components/icons';

function SupportTimeline() {
  const { t } = useTranslation('services');
  const supportSteps = [
    { icon: ChatIcon, title: t('contact.steps.contactTitle'), text: t('contact.steps.contactText') },
    { icon: TicketIcon, title: t('contact.steps.ticketTitle'), text: t('contact.steps.ticketText') },
    { icon: SparklesIcon, title: t('contact.steps.discussTitle'), text: t('contact.steps.discussText') },
    { icon: BoltIcon, title: t('contact.steps.startTitle'), text: t('contact.steps.startText') },
  ];

  return (
    <div className="mx-auto mb-12 max-w-4xl">
      <h2 className="mb-6 text-center text-lg font-extrabold text-white">
        <Trans t={t} i18nKey="contact.journeyTitle" components={[<span className="gold-text" />]} />
      </h2>
      <ol className="grid gap-4 sm:grid-cols-4">
        {supportSteps.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="relative flex flex-col items-center text-center">
            {/* Connector line between steps */}
            {i < supportSteps.length - 1 && (
              <span className="pointer-events-none absolute start-[calc(50%+2rem)] top-7 hidden h-px w-[calc(100%-4rem)] bg-gradient-to-l ltr:bg-gradient-to-r from-gold/40 to-gold/10 sm:block" />
            )}
            <span className="icon-tile relative h-14 w-14">
              <Icon className="h-6 w-6" />
              <span className="absolute -end-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-l from-gold-dark to-gold text-[10px] font-black text-night">
                {i + 1}
              </span>
            </span>
            <h3 className="mt-3 text-sm font-extrabold text-white">{title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500">{text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function Contact() {
  const { t } = useTranslation('services');
  const { settings } = useSettings();
  const { user, loginWithDiscord, loginWithGoogle } = useUser();
  const { openChat } = useChat();
  const toPath = useLocalePath();

  const socialLabels = {
    discord: t('contact.social.discord'),
    instagram: t('contact.social.instagram'),
    twitter: t('contact.social.twitter'),
    youtube: t('contact.social.youtube'),
    tiktok: t('contact.social.tiktok'),
  };
  const socials = Object.entries(settings.socialLinks || {}).filter(
    ([key, url]) => socialLabels[key] && url
  );

  const supportEmail = settings.supportEmail || '';
  const discordContact = settings.discordName || settings.discordInviteUrl || '';
  const hasSupportInfo = Boolean(supportEmail || discordContact);

  const whatsappNumber = settings.whatsappNumber || '';
  const whatsappUrl = whatsappNumber
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(t('contact.whatsappMessage'))}`
    : '';

  const responseTime = settings.responseTime || t('contact.defaultResponseTime');

  return (
    <div className="relative">
      <Seo seo={contactSeo({ settings })} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-12">
        <div className="mb-10 text-center">
          <p className="section-kicker justify-center">{t('contact.kicker')}</p>
          <h1 className="text-3xl font-black text-white sm:text-4xl">
            <Trans t={t} i18nKey="contact.title" components={[<span className="gold-text" />]} />
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-neutral-400">
            {t('contact.subtitle')}
          </p>
        </div>

        {/* How it works */}
        <SupportTimeline />

        {/* Contact channels */}
        <div className="mx-auto grid max-w-4xl gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {/* In-site chat — the path for customers without Discord */}
          <div className="card-premium flex flex-col items-center gap-4 py-10 text-center">
            <div className="icon-tile h-16 w-16">
              <ChatIcon className="h-8 w-8" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">{t('contact.siteChat')}</h2>
              <p className="mt-1 text-sm text-neutral-400">
                {t('contact.siteChatText')}
              </p>
            </div>
            {user ? (
              <button
                type="button"
                onClick={() => openChat()}
                className="btn-gold px-6 py-2.5 text-sm"
              >
                {t('contact.startChat')}
              </button>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <p className="text-xs text-neutral-500">{t('contact.loginFirst')}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => loginWithDiscord(toPath('/contact'))}
                    className="btn-gold px-4 py-2 text-xs"
                  >
                    <DiscordIcon className="h-4 w-4" />
                    {t('contact.discordBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => loginWithGoogle(toPath('/contact'))}
                    className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-bold text-neutral-300 transition hover:border-white/25 hover:text-white"
                  >
                    Google
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="card-premium flex flex-col items-center gap-4 py-10 text-center">
            <div className="icon-tile h-16 w-16">
              <DiscordIcon className="h-8 w-8" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">{t('contact.discordServer')}</h2>
              <p className="mt-1 text-sm text-neutral-400">{t('contact.discordServerText')}</p>
            </div>
            {settings.discordInviteUrl ? (
              <a
                href={settings.discordInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold px-6 py-2.5 text-sm"
              >
                {t('contact.joinNow')}
              </a>
            ) : (
              <p className="text-xs text-neutral-500">{t('contact.linkUnavailable')}</p>
            )}
          </div>

          <div className="card-premium flex flex-col items-center gap-4 py-10 text-center">
            <div className="icon-tile h-16 w-16">
              <TicketIcon className="h-8 w-8" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">{t('contact.openTicketTitle')}</h2>
              <p className="mt-1 text-sm text-neutral-400">{t('contact.openTicketText')}</p>
            </div>
            {settings.discordTicketUrl ? (
              <a
                href={settings.discordTicketUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold px-6 py-2.5 text-sm"
              >
                {t('contact.openTicket')}
              </a>
            ) : (
              <p className="text-xs text-neutral-500">
                {t('contact.ticketUnavailable')}
              </p>
            )}
          </div>

          {whatsappUrl ? (
            <div className="card-premium flex flex-col items-center gap-4 py-10 text-center sm:col-span-2 lg:col-span-1">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#25D366]/30 bg-gradient-to-b from-[#25D366]/10 to-transparent text-[#25D366]">
                <WhatsAppIcon className="h-8 w-8" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">{t('contact.whatsapp')}</h2>
                <p className="mt-1 text-sm text-neutral-400">{t('contact.whatsappText')}</p>
              </div>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#25D366] px-6 py-2.5 text-sm font-bold text-night transition hover:brightness-110"
              >
                <WhatsAppIcon className="h-5 w-5" />
                {t('contact.whatsappCta')}
              </a>
            </div>
          ) : (
            <div className="card-premium hidden flex-col items-center justify-center gap-3 py-10 text-center lg:flex">
              <div className="icon-tile h-16 w-16">
                <ChatIcon className="h-8 w-8" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">{t('contact.quickReply')}</h2>
                <p className="mt-1 text-sm text-neutral-400">
                  {t('contact.expectedResponse', { time: responseTime })}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Support team info */}
        <div className="mx-auto mt-8 max-w-4xl">
          <div className="card-premium !border-gold/15">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-4">
              <h2 className="text-lg font-extrabold text-white">
                <Trans
                  t={t}
                  i18nKey="contact.supportTeam"
                  values={{ name: settings.businessName || 'Light Store' }}
                  components={[<span className="gold-text" />]}
                />
              </h2>
              <span className="badge border border-gold/25 bg-gold/5 text-gold">
                {t('contact.responseBadge', { time: responseTime })}
              </span>
            </div>

            {hasSupportInfo ? (
              <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                {supportEmail && (
                  <div className="rounded-xl border border-white/10 bg-night/60 px-4 py-3 text-center">
                    <dt className="mb-1 text-xs text-neutral-500">{t('contact.supportEmail')}</dt>
                    <dd>
                      <a
                        href={`mailto:${supportEmail}`}
                        className="font-bold text-gold hover:text-gold-light"
                        dir="ltr"
                      >
                        {supportEmail}
                      </a>
                    </dd>
                  </div>
                )}
                {discordContact && (
                  <div className={`rounded-xl border border-white/10 bg-night/60 px-4 py-3 text-center ${supportEmail ? '' : 'sm:col-span-2'}`}>
                    <dt className="mb-1 text-xs text-neutral-500">{t('contact.discordLabel')}</dt>
                    <dd className="font-bold text-white" dir="ltr">
                      {settings.discordName ? (
                        settings.discordName
                      ) : (
                        <a
                          href={settings.discordInviteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-gold hover:text-gold-light"
                        >
                          {settings.discordInviteUrl}
                        </a>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className="mt-4 rounded-lg border border-gold/20 bg-gold/5 px-4 py-3 text-center text-sm text-gold-light">
                {t('contact.noContactInfo')}
              </p>
            )}
          </div>
        </div>

        {socials.length > 0 && (
          <div className="mx-auto mt-10 max-w-4xl">
            <h2 className="mb-5 text-center text-lg font-extrabold text-white">{t('contact.followUs')}</h2>
            <div className="flex flex-wrap justify-center gap-3">
              {socials.map(([key, url]) => (
                <a
                  key={key}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-outline px-5 py-2 text-sm"
                >
                  <ExternalIcon />
                  {socialLabels[key]}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
