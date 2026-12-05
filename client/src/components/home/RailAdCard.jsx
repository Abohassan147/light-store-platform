import { SparklesIcon, ArrowLeftIcon } from '../icons';
import { adBgClass, AdLink, AdPicture, isImageOnly } from './adUtils';

/* One ad inside a homepage rail (placements right_rail / left_rail — legacy
   hero_side_top / hero_side_bottom normalize to them). The card takes the
   rail's width and its height follows the IMAGE's natural aspect ratio, so
   designed artwork (Arabic text included) is never cropped, stretched or
   letterboxed — whatever portrait ratio the admin uploads renders complete,
   over the premium dark background, with rounded corners.
   image_only → the artwork is the whole ad (no overlay text, no shading);
   image_with_overlay → only fields the admin explicitly filled are drawn;
   no image at all → a 3:4 gradient card with the entered text. */
export default function RailAdCard({ ad, className = '' }) {
  const imageOnly = isImageOnly(ad);
  const hasImage = Boolean(ad.desktopImage || ad.mobileImage);
  return (
    <AdLink
      href={ad.buttonLink}
      aria-label={ad.imageAlt || ad.title}
      className={`group relative block w-full overflow-hidden rounded-2xl border border-white/5 transition-all duration-300 hover:-translate-y-0.5 hover:border-gold/30 hover:shadow-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 ${adBgClass(
        ad.background
      )} ${className}`}
    >
      {hasImage ? (
        // Natural-ratio artwork: the image itself defines the card height
        <AdPicture ad={ad} fit="natural" />
      ) : (
        // Text-only rail ad — stable portrait card on the preset background
        <div className="aspect-[3/4] w-full" />
      )}
      {!imageOnly && hasImage && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night/90 via-night/25 to-transparent" />
      )}
      {!imageOnly && (
        <div className="absolute inset-0 flex flex-col justify-end gap-1.5 p-4">
          {ad.badge && (
            <span className="inline-flex w-fit items-center gap-1 rounded-full border border-gold/30 bg-night/60 px-2.5 py-0.5 text-[10px] font-black text-gold backdrop-blur-sm">
              <SparklesIcon className="h-3 w-3" />
              {ad.badge}
            </span>
          )}
          {ad.title && (
            <h3 className="line-clamp-2 text-sm font-black leading-snug text-white drop-shadow sm:text-base">
              {ad.title}
            </h3>
          )}
          {ad.subtitle && (
            <p className="line-clamp-2 text-xs text-neutral-300">{ad.subtitle}</p>
          )}
          {ad.buttonText && ad.buttonLink && (
            <span className="pointer-events-none mt-0.5 inline-flex w-fit items-center gap-1.5 text-xs font-bold text-gold transition group-hover:text-gold-light">
              {ad.buttonText}
              <ArrowLeftIcon className="h-3 w-3 transition-transform group-hover:-translate-x-0.5 ltr:group-hover:translate-x-0.5" />
            </span>
          )}
        </div>
      )}
    </AdLink>
  );
}
