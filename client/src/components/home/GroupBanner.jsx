/* Homepage section dividers.

   Uploaded artwork is shown AS DESIGNED: full width at its own natural
   aspect ratio — never cropped, never letterboxed, and without a wrapper
   frame (the artwork carries its own border/rounding). The name overlay is
   opt-in (showTitle === true) because uploaded banners normally already
   contain the section name; when it is off an sr-only heading keeps the
   document outline intact for screen readers and SEO.

   Phones never render the wide artwork — it would be unreadable at 375px.
   The <img> is kept OUT of the tree there (useMediaQuery, not a CSS hide)
   so the multi-megabyte file is never downloaded on mobile data. */
import { useTranslation } from 'react-i18next';
import useMediaQuery from '../../lib/useMediaQuery';
import CategoryIcon from '../CategoryIcon';

// Tailwind's sm breakpoint — artwork renders from tablet width up
const DESKTOP = '(min-width: 640px)';

/* Per-category header above its carousel: artwork on tablet/desktop, plain
   text row header on phones (same markup ServiceCarousel would render). */
export function CategoryBanner({ cat, count = 0, kicker }) {
  const { t } = useTranslation('home');
  const showArtwork = useMediaQuery(DESKTOP);
  const overlay = cat.imageShowTitle === true;

  if (!showArtwork) {
    return (
      <div className="mb-4 min-w-0">
        {kicker && <p className="section-kicker !mb-1">{kicker}</p>}
        <h2 className="truncate text-lg font-extrabold text-white">
          <CategoryIcon icon={cat.icon} className="me-1.5 inline-block align-[-0.125em]" />
          {cat.name}
        </h2>
      </div>
    );
  }

  return (
    <div className="relative mb-4">
      <img
        src={cat.image}
        alt={cat.imageAlt || cat.name}
        width={cat.imageWidth || undefined}
        height={cat.imageHeight || undefined}
        loading="lazy"
        decoding="async"
        className="h-auto w-full"
      />
      {overlay ? (
        <>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-night/80 via-night/25 to-transparent ltr:bg-gradient-to-r" />
          <div className="absolute inset-y-0 start-0 flex items-center gap-2.5 ps-6">
            <CategoryIcon icon={cat.icon} className="text-2xl drop-shadow" />
            <div>
              <h2 className="text-lg font-extrabold text-white drop-shadow sm:text-xl">
                {cat.name}
              </h2>
              {count > 0 && (
                <p className="text-[11px] font-bold text-neutral-300">{t('counts.services', { count })}</p>
              )}
            </div>
          </div>
        </>
      ) : (
        <h2 className="sr-only">{cat.name}</h2>
      )}
    </div>
  );
}

export default function GroupBanner({ title, icons = [], count = 0, banner = null }) {
  const { t } = useTranslation('home');
  const showArtwork = useMediaQuery(DESKTOP);
  const builtIn = (
    <div className="relative overflow-hidden rounded-3xl border border-gold/25 bg-gradient-to-l from-card via-night to-card px-6 py-8 text-center sm:py-10">
      <div className="pointer-events-none absolute inset-0 bg-grid-gold opacity-70" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-gold/70 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-l from-transparent via-gold/40 to-transparent" />
      <div className="pointer-events-none absolute -start-20 top-1/2 h-56 w-56 -translate-y-1/2 rounded-full bg-gold/10 blur-3xl" />
      <div className="pointer-events-none absolute -end-20 top-1/2 h-56 w-56 -translate-y-1/2 rounded-full bg-gold/10 blur-3xl" />

      <div className="relative">
        {icons.length > 0 && (
          <div className="mb-3 flex items-center justify-center gap-2">
            {icons.slice(0, 3).map((icon, i) => (
              <span
                key={`${icon}-${i}`}
                className={`icon-tile h-12 w-12 rounded-2xl text-2xl ${
                  i === 1 ? 'h-14 w-14 text-3xl' : 'opacity-80'
                }`}
              >
                <CategoryIcon icon={icon} />
              </span>
            ))}
          </div>
        )}
        <h2 className="text-2xl font-black sm:text-3xl">
          <span className="gold-text">{title}</span>
        </h2>
        {count > 0 && (
          <p className="mt-1.5 text-xs font-bold tracking-widest text-neutral-500">
            {t('counts.servicesAvailable', { count })}
          </p>
        )}
      </div>
    </div>
  );

  if (!banner?.image || !showArtwork) return builtIn;

  const overlay = banner.showTitle === true;
  return (
    <div className="relative">
      <img
        src={banner.image}
        alt={banner.imageAlt || title}
        width={banner.imageWidth || undefined}
        height={banner.imageHeight || undefined}
        loading="lazy"
        decoding="async"
        className="h-auto w-full"
      />
      {overlay ? (
        <>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night/85 via-night/20 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-5 text-center">
            <h2 className="text-2xl font-black drop-shadow sm:text-3xl">
              <span className="gold-text">{title}</span>
            </h2>
            {count > 0 && (
              <p className="mt-1 text-xs font-bold tracking-widest text-neutral-300">
                {t('counts.servicesAvailable', { count })}
              </p>
            )}
          </div>
        </>
      ) : (
        <h2 className="sr-only">{title}</h2>
      )}
    </div>
  );
}
