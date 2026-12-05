import { useTranslation, Trans } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import { SparklesIcon, ArrowLeftIcon } from '../icons';
import CategoryIcon from '../CategoryIcon';
import { adBgClass, AdLink, AdPicture, isImageOnly } from './adUtils';

/* Large gradient/photo card — deliberately different from the service tile.
   image_only → the artwork is the whole ad (no overlay text, no shading);
   image_with_overlay → only fields the admin explicitly filled are drawn
   (no default CTA text is ever inserted over a real advertisement). */
export function SpotlightCard({ ad }) {
  const imageOnly = isImageOnly(ad);
  const hasImage = Boolean(ad.desktopImage || ad.mobileImage);
  return (
    <AdLink
      href={ad.buttonLink}
      aria-label={ad.imageAlt || ad.title}
      className={`group relative block aspect-[16/10] overflow-hidden rounded-3xl border border-white/5 transition-all duration-300 hover:-translate-y-1 hover:border-gold/30 hover:shadow-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 ${adBgClass(
        ad.background
      )}`}
    >
      <div className="absolute inset-0">
        <AdPicture ad={ad} className="transition duration-700 group-hover:scale-[1.04]" />
      </div>
      {!imageOnly && hasImage && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night/90 via-night/30 to-transparent" />
      )}
      {/* Soft light sweep on hover */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(212,175,55,0.12),transparent_70%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
      {!imageOnly && (
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-5">
          {ad.badge && (
            <span className="inline-flex w-fit items-center gap-1 rounded-full border border-gold/30 bg-night/60 px-2.5 py-0.5 text-[10px] font-black text-gold backdrop-blur-sm">
              <SparklesIcon className="h-3 w-3" />
              {ad.badge}
            </span>
          )}
          {ad.title && <h3 className="text-lg font-black text-white drop-shadow">{ad.title}</h3>}
          {ad.subtitle && <p className="line-clamp-2 text-xs text-neutral-300">{ad.subtitle}</p>}
          {ad.buttonText && (
            <span className="pointer-events-none mt-1 inline-flex w-fit items-center gap-1.5 text-xs font-bold text-gold transition group-hover:text-gold-light">
              {ad.buttonText}
              <ArrowLeftIcon className="h-3 w-3 transition-transform group-hover:-translate-x-0.5 ltr:group-hover:translate-x-0.5" />
            </span>
          )}
        </div>
      )}
    </AdLink>
  );
}

/* Fallback world card built from a real category (no ads configured) */
const WORLD_GRADIENTS = [
  'from-indigo-500/[0.14] via-card to-night',
  'from-gold/[0.14] via-card to-night',
  'from-emerald-500/[0.12] via-card to-night',
  'from-sky-500/[0.12] via-card to-night',
];

function WorldCard({ category, count, index }) {
  const { t } = useTranslation('home');
  return (
    <LocaleLink
      to={`/services?category=${category.slug}`}
      className={`group relative block aspect-[16/10] overflow-hidden rounded-3xl border border-white/5 bg-gradient-to-bl transition-all duration-300 hover:-translate-y-1 hover:border-gold/30 hover:shadow-gold ${
        WORLD_GRADIENTS[index % WORLD_GRADIENTS.length]
      }`}
    >
      <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-50" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(212,175,55,0.12),transparent_70%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
      <span className="absolute start-5 top-5 text-4xl transition-transform duration-300 group-hover:scale-110">
        <CategoryIcon icon={category.icon} fallback="✦" />
      </span>
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-5">
        <h3 className="text-lg font-black text-white">{category.name}</h3>
        <p className="text-xs text-neutral-400">
          {count > 0 ? t('counts.servicesAvailable', { count }) : t('worlds.customServices')}
        </p>
        <span className="mt-1 inline-flex w-fit items-center gap-1.5 text-xs font-bold text-gold transition group-hover:text-gold-light">
          {t('worlds.explore')}
          <ArrowLeftIcon className="h-3 w-3 transition-transform group-hover:-translate-x-0.5 ltr:group-hover:translate-x-0.5" />
        </span>
      </div>
    </LocaleLink>
  );
}

/* "اختر عالمك": admin category_spotlight ads when configured, otherwise big
   cards for the top real categories. Never rendered empty. */
export default function WorldsSection({ categories, services, spotlightAds }) {
  const { t } = useTranslation('home');
  const useAds = spotlightAds.length >= 2;
  const worldCategories = categories.slice(0, 4);
  if (!useAds && worldCategories.length < 2) return null;

  const countFor = (slug) => services.filter((s) => s.category?.slug === slug).length;
  const items = useAds ? spotlightAds.slice(0, 4) : worldCategories;

  return (
    <section>
      <div className="mb-5 text-center">
        <p className="section-kicker justify-center !mb-2">{t('worlds.kicker')}</p>
        <h2 className="section-title">
          <Trans t={t} i18nKey="worlds.title" components={{ gold: <span className="gold-text" /> }} />
        </h2>
      </div>
      <div
        className={`grid gap-4 sm:grid-cols-2 ${
          items.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        }`}
      >
        {useAds
          ? items.map((ad) => <SpotlightCard key={ad._id} ad={ad} />)
          : items.map((cat, i) => (
              <WorldCard key={cat._id} category={cat} count={countFor(cat.slug)} index={i} />
            ))}
      </div>
    </section>
  );
}
