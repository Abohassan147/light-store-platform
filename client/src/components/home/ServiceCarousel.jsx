import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import { serviceKey } from '../../lib/homeSections';
import ServiceTile from './ServiceTile';
import { ChevronLeftIcon, ChevronRightIcon, ArrowLeftIcon } from '../icons';
import useRailScroll from './useRailScroll';

function TileSkeleton() {
  return (
    <div className="shrink-0 animate-pulse overflow-hidden rounded-2xl border border-white/5 bg-card">
      <div className="aspect-video w-full bg-white/5" />
      <div className="space-y-2 p-3.5">
        <div className="h-3 w-16 rounded bg-white/10" />
        <div className="h-4 w-3/4 rounded bg-white/10" />
        <div className="h-3 w-full rounded bg-white/5" />
        <div className="h-3 w-2/3 rounded bg-white/5" />
      </div>
    </div>
  );
}

const ARROW_BTN =
  'flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-neutral-300 transition hover:border-gold/40 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 disabled:cursor-default disabled:opacity-25 disabled:hover:border-white/10 disabled:hover:text-neutral-300';

/* Horizontal service carousel: native snap scrolling + touch swipe + mouse
   drag (real threshold — a plain click still opens the card). The arrows and
   the "view all" link live in one control row directly below the cards; the
   arrows appear only when the track actually overflows and disable at the
   ends. All scroll math is RTL-aware (useRailScroll). */
export default function ServiceCarousel({
  kicker,
  title,
  services,
  loading,
  seeAllLink,
  emptyText = null, // defaults to the translated carousel.empty string
  tabs = null, // optional node rendered between the header and the track
  trackKey, // changes remount the track with a short fade (tab switches)
  banner = null, // optional node drawn INSTEAD of the kicker/title header
}) {
  const { t } = useTranslation('home');
  const { railRef, canBack, canForward, hasOverflow, scrollByCard, railHandlers } =
    useRailScroll();

  return (
    <section>
      {banner || (
        <div className="mb-4 min-w-0">
          {kicker && <p className="section-kicker !mb-1">{kicker}</p>}
          <h2 className="truncate text-lg font-extrabold text-white sm:text-xl">{title}</h2>
        </div>
      )}

      {tabs && <div className="mb-4">{tabs}</div>}

      {loading ? (
        <div className="card-track scrollbar-none -mx-4 -mt-3 -mb-6 flex gap-4 overflow-x-hidden px-4 pt-3 pb-6">
          {Array.from({ length: 5 }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      ) : services.length ? (
        <>
          {/* Vertical padding INSIDE the scroll viewport gives the hover lift +
             shadow room to render (overflow-x:auto always clips vertically —
             overflow-y:visible is not honored next to a scrolling axis).
             The negative margins hand that space back to the layout, so the
             section height doesn't change. Horizontal px keeps the first/last
             card's shadow and border inside the viewport. */}
          <div
            key={trackKey}
            ref={railRef}
            {...railHandlers}
            className={`card-track scrollbar-none -mx-4 -mt-3 -mb-6 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-ps-4 px-4 pt-3 pb-6 select-none ${
              trackKey !== undefined ? 'animate-fade-in' : ''
            } ${
              // A handful of cards must not huddle at one edge of a wide row —
              // center them (only when nothing scrolls, so RTL math is untouched)
              !hasOverflow ? 'justify-center' : ''
            }`}
          >
            {services.map((service) => (
              <ServiceTile key={serviceKey(service) || service._id} service={service} />
            ))}
          </div>

          {/* Control row below the cards: view-all + arrows in one place */}
          {(seeAllLink || hasOverflow) && (
            <div className="mt-3 flex items-center justify-between gap-3">
              {seeAllLink ? (
                <LocaleLink
                  to={seeAllLink}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-gold hover:text-gold-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60"
                >
                  {t('carousel.seeAll')}
                  <ArrowLeftIcon />
                </LocaleLink>
              ) : (
                <span />
              )}
              {hasOverflow && (
                <div className="flex gap-1.5" role="group" aria-label={t('carousel.navAria')}>
                  {/* RTL: back = toward the start (visually right), forward =
                      reveal more (visually left) — icons match the motion */}
                  <button
                    type="button"
                    onClick={() => scrollByCard('back')}
                    disabled={!canBack}
                    aria-label={t('carousel.prevAria')}
                    className={ARROW_BTN}
                  >
                    <ChevronRightIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollByCard('forward')}
                    disabled={!canForward}
                    aria-label={t('carousel.nextAria')}
                    className={ARROW_BTN}
                  >
                    <ChevronLeftIcon className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-white/10 bg-card/40 py-10 text-center">
          <span className="text-2xl">✨</span>
          <p className="text-sm text-neutral-400">{emptyText ?? t('carousel.empty')}</p>
          {seeAllLink && (
            <LocaleLink to={seeAllLink} className="text-xs font-bold text-gold hover:text-gold-light">
              {t('carousel.browseAll')}
            </LocaleLink>
          )}
        </div>
      )}
    </section>
  );
}
