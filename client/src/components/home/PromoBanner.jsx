import { SparklesIcon, ArrowLeftIcon } from '../icons';
import { adBgClass, AdLink, AdPicture, isImageOnly } from './adUtils';

/* Wide promotional banner between homepage sections (placement: mid_page).
   `compact` renders the smaller sidebar variant.
   image_only → the artwork is the whole ad (no overlay text, no shading);
   image_with_overlay → only fields the admin explicitly filled are drawn. */
export default function PromoBanner({ ad, compact = false }) {
  const imageOnly = isImageOnly(ad);
  const hasImage = Boolean(ad.desktopImage || ad.mobileImage);
  return (
    <AdLink
      href={ad.buttonLink}
      aria-label={ad.imageAlt || ad.title}
      className={`group relative block w-full overflow-hidden rounded-3xl border border-white/5 transition-all duration-300 hover:border-gold/25 hover:shadow-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 ${
        compact ? 'aspect-[16/7] sm:aspect-[16/6]' : 'aspect-[4/2] sm:aspect-[21/5]'
      } ${adBgClass(ad.background)}`}
    >
      <div className="absolute inset-0">
        <AdPicture ad={ad} className="transition duration-700 group-hover:scale-[1.03]" />
      </div>
      {/* Readability overlay — only when text actually sits on a photo */}
      {!imageOnly && hasImage && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-night/85 via-night/30 to-transparent ltr:bg-gradient-to-r" />
      )}
      {!imageOnly && (
        <div className="absolute inset-0 flex items-center">
          <div className={`w-full ${compact ? 'px-5' : 'px-6 sm:px-10'}`}>
            <div className="max-w-lg">
              {ad.badge && (
                <span className="mb-2 inline-flex items-center gap-1 rounded-full border border-gold/30 bg-night/60 px-2.5 py-0.5 text-[11px] font-black text-gold backdrop-blur-sm">
                  <SparklesIcon className="h-3 w-3" />
                  {ad.badge}
                </span>
              )}
              {ad.title && (
                <h3
                  className={`font-black leading-tight text-white drop-shadow ${
                    compact ? 'text-lg' : 'text-xl sm:text-3xl'
                  }`}
                >
                  {ad.title}
                </h3>
              )}
              {ad.subtitle && (
                <p
                  className={`mt-1.5 line-clamp-2 text-neutral-300 ${
                    compact ? 'hidden text-xs sm:block' : 'hidden text-sm sm:block'
                  }`}
                >
                  {ad.subtitle}
                </p>
              )}
              {ad.buttonText && ad.buttonLink && (
                <span
                  className={`pointer-events-none mt-3 inline-flex items-center gap-1.5 font-bold text-gold transition group-hover:text-gold-light ${
                    compact ? 'text-xs' : 'text-sm'
                  }`}
                >
                  {ad.buttonText}
                  <ArrowLeftIcon className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5 ltr:group-hover:translate-x-0.5" />
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </AdLink>
  );
}
