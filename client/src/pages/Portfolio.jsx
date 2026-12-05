import { useEffect, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { portfolioSeo, portfolioItemPath } from '../lib/seo';
import Loader from '../components/Loader';
import { LocaleLink } from '../i18n/LocaleLink';
import {
  DiscordIcon,
  SparklesIcon,
  ArrowLeftIcon,
} from '../components/icons';

/* Portfolio card image with a premium fallback when missing or failed */
function ItemImage({ item, tall = false }) {
  const [failed, setFailed] = useState(false);
  const showImage = item.image && !failed;

  if (showImage) {
    return (
      <div className="overflow-hidden">
        <img
          src={item.image}
          alt={item.imageAlt || item.title}
          className={`w-full bg-night object-cover object-center transition duration-500 group-hover:scale-105 ${
            tall ? 'h-72 sm:h-96' : 'h-48'
          }`}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div
      className={`relative flex w-full items-center justify-center bg-gradient-to-b from-coal to-night ${
        tall ? 'h-72 sm:h-96' : 'h-48'
      }`}
    >
      <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-60" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.1),transparent_70%)]" />
      <span className="icon-tile relative h-14 w-14 text-2xl">✦</span>
    </div>
  );
}

/* Shown only when no published works exist — no fake/hardcoded projects */
function PortfolioEmptyState({ settings }) {
  const { t } = useTranslation('services');
  return (
    <div className="relative mx-auto max-w-2xl overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-b from-card to-night p-10 text-center sm:p-14">
      <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-50" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.08),transparent_70%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-gold/50 to-transparent" />
      <div className="relative">
        <span className="icon-tile mx-auto mb-5 flex h-16 w-16 text-3xl">
          <SparklesIcon className="h-8 w-8" />
        </span>
        <h2 className="text-xl font-black text-white sm:text-2xl">
          <Trans t={t} i18nKey="portfolio.emptyTitle" components={[<span className="gold-text" />]} />
        </h2>
        <p className="mx-auto mt-3 mb-7 max-w-md text-sm leading-relaxed text-neutral-400">
          {t('portfolio.emptyText')}
        </p>
        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
          {settings.discordInviteUrl && (
            <a
              href={settings.discordInviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-gold px-7"
            >
              <DiscordIcon />
              {t('portfolio.followDiscord')}
            </a>
          )}
          <LocaleLink to="/services" className="btn-outline px-7">
            {t('portfolio.startProject')}
            <ArrowLeftIcon />
          </LocaleLink>
        </div>
      </div>
    </div>
  );
}

/* Standard grid card — the whole card opens the project page */
function ProjectCard({ item }) {
  const { t } = useTranslation('services');
  return (
    <LocaleLink to={portfolioItemPath(item)} className="card-premium group block overflow-hidden !p-0">
      <ItemImage item={item} />
      <div className="p-5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {item.category && (
            <span className="inline-block rounded-full bg-gold/10 px-3 py-0.5 text-xs font-bold text-gold">
              {item.category}
            </span>
          )}
          {item.featured && (
            <span className="inline-block rounded-full bg-gradient-to-l from-gold-dark to-gold px-3 py-0.5 text-xs font-black text-night">
              {t('portfolio.featuredBadge')}
            </span>
          )}
        </div>
        <h3 className="font-extrabold text-white transition group-hover:text-gold-light">
          {item.title}
        </h3>
        {(item.shortDescription || item.description) && (
          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-neutral-400">
            {item.shortDescription || item.description}
          </p>
        )}
        <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-gold transition group-hover:text-gold-light">
          {t('portfolio.viewProject')}
          <ArrowLeftIcon className="transition-transform rtl:group-hover:-translate-x-0.5 ltr:group-hover:translate-x-0.5" />
        </span>
      </div>
    </LocaleLink>
  );
}

/* Single-project layout: one elegant wide featured card, no empty grid gaps */
function FeaturedProject({ item }) {
  const { t } = useTranslation('services');
  return (
    <LocaleLink
      to={portfolioItemPath(item)}
      className="card-premium group mx-auto block max-w-3xl overflow-hidden !p-0"
    >
      <ItemImage item={item} tall />
      <div className="p-6 sm:p-8">
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {item.category && (
            <span className="inline-block rounded-full bg-gold/10 px-3 py-0.5 text-xs font-bold text-gold">
              {item.category}
            </span>
          )}
        </div>
        <h3 className="text-xl font-black text-white transition group-hover:text-gold-light sm:text-2xl">
          {item.title}
        </h3>
        {(item.shortDescription || item.description) && (
          <p className="mt-3 line-clamp-3 leading-relaxed text-neutral-400">
            {item.shortDescription || item.description}
          </p>
        )}
        <span className="btn-gold mt-6 inline-flex px-7 py-2.5 text-sm">
          {t('portfolio.viewProjectDetails')}
          <ArrowLeftIcon />
        </span>
      </div>
    </LocaleLink>
  );
}

export default function Portfolio() {
  const { t } = useTranslation('services');
  const { settings } = useSettings();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState('');

  useEffect(() => {
    api
      .get('/portfolio')
      .then(({ data }) => setItems(Array.isArray(data) ? data : []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Category chips only exist when the projects actually have categories
  const categories = useMemo(
    () => [...new Set(items.map((i) => i.category).filter(Boolean))],
    [items]
  );
  const filtered = useMemo(
    () => (activeCategory ? items.filter((i) => i.category === activeCategory) : items),
    [items, activeCategory]
  );

  return (
    <div className="relative">
      <Seo seo={portfolioSeo({ settings })} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-12">
        <div className="mb-10 text-center">
          <p className="section-kicker justify-center">{t('portfolio.kicker')}</p>
          <h1 className="text-3xl font-black text-white sm:text-4xl">
            <Trans t={t} i18nKey="portfolio.title" components={[<span className="gold-text" />]} />
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-neutral-400">
            {t('portfolio.subtitle')}
          </p>
        </div>

        {/* Category chips (only with 2+ real categories) */}
        {!loading && categories.length > 1 && (
          <div className="mb-8 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setActiveCategory('')}
              className={`rounded-full px-5 py-2 text-sm font-bold transition ${
                !activeCategory
                  ? 'bg-gradient-to-l from-gold-dark to-gold text-night shadow-gold'
                  : 'border border-white/10 bg-card/50 text-neutral-300 hover:border-gold/40 hover:text-gold'
              }`}
            >
              {t('portfolio.all')}
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(activeCategory === cat ? '' : cat)}
                aria-pressed={activeCategory === cat}
                className={`rounded-full px-5 py-2 text-sm font-bold transition ${
                  activeCategory === cat
                    ? 'bg-gradient-to-l from-gold-dark to-gold text-night shadow-gold'
                    : 'border border-white/10 bg-card/50 text-neutral-300 hover:border-gold/40 hover:text-gold'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <Loader />
        ) : filtered.length === 0 ? (
          items.length === 0 ? (
            <PortfolioEmptyState settings={settings} />
          ) : (
            <p className="py-10 text-center text-sm text-neutral-400">
              {t('portfolio.noneInCategory')}{' '}
              <button
                type="button"
                onClick={() => setActiveCategory('')}
                className="font-bold text-gold hover:text-gold-light"
              >
                {t('portfolio.showAll')}
              </button>
            </p>
          )
        ) : filtered.length === 1 ? (
          <FeaturedProject item={filtered[0]} />
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((item) => (
              <ProjectCard key={item._id} item={item} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
