import { useEffect, useMemo, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { motion } from 'framer-motion';
import { LocaleLink } from '../i18n/LocaleLink';
import api from '../api/axios';
import { buildHomeCatalog, activeDeals, featuredServices } from '../lib/homeCatalog';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { homeSeo } from '../lib/seo';
import HeroSlider from '../components/home/HeroSlider';
import RailAdCard from '../components/home/RailAdCard';
import ServiceCarousel from '../components/home/ServiceCarousel';
import GroupBanner, { CategoryBanner } from '../components/home/GroupBanner';
import WorldsSection from '../components/home/WorldsSection';
import HowItWorks from '../components/home/HowItWorks';
import PortfolioShowcase from '../components/home/PortfolioShowcase';
import PromoBanner from '../components/home/PromoBanner';
import {
  DiscordIcon,
  BoltIcon,
  ShieldIcon,
  ChatIcon,
  GemIcon,
  ArrowLeftIcon,
} from '../components/icons';
import CategoryIcon from '../components/CategoryIcon';

const whyUs = [
  { icon: GemIcon, key: 'quality' },
  { icon: ChatIcon, key: 'support' },
  { icon: ShieldIcon, key: 'payment' },
  { icon: BoltIcon, key: 'delivery' },
];

/* Light one-time reveal wrapper for page sections */
function Reveal({ children }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.4 }}
    >
      {children}
    </motion.div>
  );
}

/* Homepage ad rail: a vertical column of stacked ads flanking the WHOLE main
   content (hero + every section) on desktop, in normal document flow — it
   starts aligned with the hero top and continues down beside the sections.
   Placements: right_rail / left_rail (legacy hero_side_top / hero_side_bottom
   normalize onto them server-side). All active ads render in sortOrder, each
   at its image's natural aspect ratio. Hidden below 1280px; renders nothing
   (reserves no space) when the placement has no live ads. */
function AdRail({ ads, side }) {
  const { t } = useTranslation('home');
  if (!ads.length) return null;
  return (
    <aside
      className={`hidden w-44 shrink-0 flex-col gap-4 pt-5 xl:flex xl:row-start-1 xl:row-span-2 2xl:w-52 min-[1800px]:w-60 ${
        side === 'right' ? 'xl:col-start-1' : 'xl:col-start-3'
      }`}
      aria-label={side === 'right' ? t('rail.rightAria') : t('rail.leftAria')}
    >
      {ads.map((ad) => (
        <RailAdCard key={ad._id} ad={ad} />
      ))}
    </aside>
  );
}

export default function Home() {
  const { t } = useTranslation('home');
  const { settings } = useSettings();
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [ads, setAds] = useState([]);
  const [portfolio, setPortfolio] = useState([]);
  const [groupBanners, setGroupBanners] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/services'),
      api.get('/categories'),
      api.get('/homepage-ads').catch(() => ({ data: [] })),
      api.get('/portfolio').catch(() => ({ data: [] })),
      api.get('/home-groups').catch(() => ({ data: [] })),
    ])
      .then(([servicesRes, categoriesRes, adsRes, portfolioRes, groupsRes]) => {
        setServices(Array.isArray(servicesRes.data) ? servicesRes.data : []);
        setCategories(Array.isArray(categoriesRes.data) ? categoriesRes.data : []);
        setAds(Array.isArray(adsRes.data) ? adsRes.data : []);
        setPortfolio(Array.isArray(portfolioRes.data) ? portfolioRes.data : []);
        setGroupBanners(Array.isArray(groupsRes.data) ? groupsRes.data : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // The public API returns canonical placements, already filtered to live ads
  const byPlacement = useMemo(() => {
    const map = {};
    for (const ad of ads) (map[ad.placement] || (map[ad.placement] = [])).push(ad);
    return map;
  }, [ads]);

  const heroAds = byPlacement.hero_main || [];
  // Rails show EVERY live ad of their placement, stacked vertically (the
  // public API already normalized legacy hero_side_* onto these keys)
  const railRight = byPlacement.right_rail || [];
  const railLeft = byPlacement.left_rail || [];
  const midPageAds = byPlacement.mid_page || [];
  const spotlightAds = byPlacement.category_spotlight || [];

  // Full-catalog storefront: every available service appears exactly once,
  // inside its own category's carousel. Categories sharing an admin-defined
  // group ("قسم الديسكورد"…) render together under one big divider banner;
  // ungrouped categories follow as standalone sections. Deals get a
  // spotlight row on top (a curated highlight — its services still live in
  // their category section, like any storefront's offers shelf).
  const catalog = useMemo(() => buildHomeCatalog(categories, services), [categories, services]);
  const deals = useMemo(() => activeDeals(services), [services]);
  const featured = useMemo(() => featuredServices(services), [services]);
  // Admin-uploaded banner artwork per group name (empty → CSS banner)
  const bannerByGroup = useMemo(() => {
    const map = new Map();
    for (const g of groupBanners) map.set(g.name, g);
    return map;
  }, [groupBanners]);

  const hasRails = !loading && railRight.length + railLeft.length > 0;

  return (
    /* Page shell — with live rail ads it becomes a three-column grid on xl+:
       right rail | main content (hero row + sections row) | left rail (RTL:
       grid column 1 is the inline start = right). Without rail ads the shell
       is exactly the classic centered content column — no reserved space. */
    <div
      className={`relative mx-auto w-full overflow-x-clip px-6 pb-10 lg:px-10 ${
        hasRails
          ? 'max-w-[1800px] xl:grid xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:items-start xl:gap-4 2xl:gap-5'
          : 'max-w-[1440px]'
      }`}
    >
      <Seo seo={homeSeo({ settings })} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-96 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.07),transparent_70%)]" />

      {hasRails && <AdRail ads={railRight} side="right" />}

      {/* 1 — Hero: the wide main slider, always the full main-column width */}
      <section className="relative pt-5 xl:col-start-2">
        <HeroSlider ads={heroAds} loading={loading} />
      </section>

      <div className="relative flex flex-col gap-10 pt-6 sm:gap-14 sm:pt-8 xl:col-start-2">
        {/* 2 — Featured spotlight: the shop window. Deals used to sit here,
            which opened every visit by leading with a discount before the
            visitor had seen a single product at full price. The offers row
            now closes the page instead (section 5). */}
        {loading && (
          <ServiceCarousel kicker={t('loadingRow.kicker')} title={t('loadingRow.title')} services={[]} loading />
        )}
        {!loading && featured.length > 0 && (
          <Reveal>
            <ServiceCarousel
              kicker={t('featured.kicker')}
              title={t('featured.title')}
              services={featured}
              loading={false}
              seeAllLink="/services?featured=1"
            />
          </Reveal>
        )}

        {/* 3 — THE full catalog: big group banners, then one complete
            carousel per category (every service appears exactly once).
            Admin mid-page banners are interleaved between group sections. */}
        {catalog.map((section, i) => (
          <div key={section.title || section.categories[0].cat._id} className="flex flex-col gap-8 sm:gap-10">
            {section.title && (
              <Reveal>
                <GroupBanner
                  title={section.display || section.title}
                  icons={section.categories.map(({ cat }) => cat.icon).filter(Boolean)}
                  count={section.categories.reduce((n, c) => n + c.items.length, 0)}
                  banner={bannerByGroup.get(section.title) || null}
                />
              </Reveal>
            )}
            {section.categories.map(({ cat, items }) => (
              <Reveal key={cat._id}>
                <ServiceCarousel
                  kicker={section.display || section.title || t('catalog.kickerFallback')}
                  title={
                    <span className="inline-flex items-center gap-2">
                      <CategoryIcon icon={cat.icon} />
                      {cat.name}
                    </span>
                  }
                  services={items}
                  loading={false}
                  seeAllLink={`/services?category=${cat.slug}`}
                  banner={
                    cat.image ? (
                      <CategoryBanner
                        cat={cat}
                        count={items.length}
                        kicker={section.display || section.title || t('catalog.kickerFallback')}
                      />
                    ) : null
                  }
                />
              </Reveal>
            ))}
            {midPageAds[i] && (
              <Reveal>
                <PromoBanner ad={midPageAds[i]} />
              </Reveal>
            )}
          </div>
        ))}

        {/* 4 — Offers, after the whole catalog: the visitor has now seen the
            full range at list price, so the discount row reads as a reason to
            come back rather than the store's opening pitch. */}
        {!loading && deals.length > 0 && (
          <Reveal>
            <ServiceCarousel
              kicker={t('deals.kicker')}
              title={t('deals.title')}
              services={deals}
              loading={false}
              seeAllLink="/services?deals=1"
            />
          </Reveal>
        )}

        {/* 5 — Admin category-spotlight ads (rendered only when configured) */}
        {!loading && spotlightAds.length >= 2 && (
          <Reveal>
            <WorldsSection categories={categories} services={services} spotlightAds={spotlightAds} />
          </Reveal>
        )}

        {/* 7 — Interactive "start your idea" banner (page copy, not ad content) */}
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl border border-gold/15 bg-gradient-to-l from-card via-night to-card p-6 sm:p-8">
            <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-60" />
            <div className="pointer-events-none absolute -start-16 top-1/2 h-48 w-48 -translate-y-1/2 rounded-full bg-gold/10 blur-3xl" />
            <div className="relative flex flex-col items-center gap-4 text-center sm:flex-row sm:justify-between sm:text-start">
              <div>
                <h2 className="text-lg font-black text-white sm:text-xl">
                  {t('idea.title')}
                </h2>
                <p className="mt-1.5 max-w-xl text-sm text-neutral-400">
                  {t('idea.text')}
                </p>
              </div>
              <LocaleLink to="/services" className="btn-gold shrink-0 px-7 py-2.5 text-sm">
                {t('idea.cta')}
                <ArrowLeftIcon />
              </LocaleLink>
            </div>
          </div>
        </Reveal>

        {/* 8 — How we work */}
        <Reveal>
          <HowItWorks />
        </Reveal>

        {/* 9 — Real portfolio work (hidden when empty) */}
        {!loading && (
          <Reveal>
            <PortfolioShowcase items={portfolio} />
          </Reveal>
        )}

        {/* 10 — Admin mid-page banners not consumed between catalog sections */}
        {!loading &&
          midPageAds.slice(catalog.length).map((ad) => (
            <Reveal key={ad._id}>
              <PromoBanner ad={ad} />
            </Reveal>
          ))}

        {/* 11 — Why LIGHT STORE (single copy — replaces the old duplicate strip) */}
        <Reveal>
          <section>
            <div className="mb-6 text-center">
              <p className="section-kicker justify-center !mb-2">{t('why.kicker')}</p>
              <h2 className="section-title">
                <Trans
                  t={t}
                  i18nKey="why.title"
                  values={{ siteName: settings.siteName }}
                  components={{ gold: <span className="gold-text" /> }}
                />
              </h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {whyUs.map(({ icon: Icon, key }, i) => (
                <div key={key} className="card-premium group !p-5 text-center">
                  <span className="pointer-events-none absolute -top-2 end-4 text-5xl font-black text-white/[0.04] transition group-hover:text-gold/10">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div className="icon-tile mx-auto mb-3 h-12 w-12 group-hover:scale-110 group-hover:border-gold/40 group-hover:shadow-gold">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mb-1.5 font-extrabold text-white">{t(`why.items.${key}.title`)}</h3>
                  <p className="text-sm leading-relaxed text-neutral-400">{t(`why.items.${key}.text`)}</p>
                </div>
              ))}
            </div>
          </section>
        </Reveal>

        {/* 12 — Final CTA before the footer */}
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-b from-card to-night p-6 text-center sm:p-10">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.1),transparent_70%)]" />
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-gold/60 to-transparent" />
            <div className="relative">
              <p className="section-kicker justify-center !mb-2">{t('cta.kicker')}</p>
              <h2 className="section-title mb-2">{t('cta.title')}</h2>
              <p className="mx-auto mb-5 max-w-xl text-sm text-neutral-400 sm:text-base">
                {t('cta.text')}
              </p>
              <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
                {settings.discordTicketUrl ? (
                  <a
                    href={settings.discordTicketUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-gold px-8"
                  >
                    <DiscordIcon />
                    {t('cta.openTicket')}
                  </a>
                ) : settings.discordInviteUrl ? (
                  <a
                    href={settings.discordInviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-gold px-8"
                  >
                    <DiscordIcon />
                    {t('cta.joinDiscord')}
                  </a>
                ) : (
                  <LocaleLink to="/services" className="btn-gold px-8">
                    {t('cta.browseServices')}
                  </LocaleLink>
                )}
                {(settings.discordTicketUrl || settings.discordInviteUrl) && (
                  <LocaleLink to="/services" className="btn-outline px-8">
                    {t('cta.browseServices')}
                  </LocaleLink>
                )}
                <LocaleLink
                  to="/contact"
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 font-bold text-neutral-300 transition hover:text-gold"
                >
                  {t('cta.contact')}
                </LocaleLink>
              </div>
            </div>
          </div>
        </Reveal>
      </div>

      {hasRails && <AdRail ads={railLeft} side="left" />}
    </div>
  );
}
