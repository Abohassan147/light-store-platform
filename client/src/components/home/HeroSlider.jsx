import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import { useSettings } from '../../context/SettingsContext';
import { SparklesIcon, ChevronLeftIcon, ChevronRightIcon, ArrowLeftIcon } from '../icons';
import { adBgClass, AdLink, AdPicture, isImageOnly } from './adUtils';

const AUTOPLAY_MS = 5000;
const SWIPE_THRESHOLD = 50; // px to change slide
const DRAG_THRESHOLD = 8; // px before a press counts as a drag (not a click)

/* Stable frame on every state (skeleton, fallback, slides) so the hero never
   shifts the layout (CLS ≈ 0). Mobile/tablet keep marketplace banner heights;
   from lg the frame follows the recommended 1920×600 artwork ratio exactly
   (capped at 420px), so hero banners render uncropped whether or not the ad
   rails narrow the main column (see Home.jsx). */
const FRAME =
  'relative w-full overflow-hidden rounded-3xl border border-white/5 h-[220px] sm:h-[300px] lg:h-auto lg:aspect-[1920/600] lg:max-h-[420px]';

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* The CTA is a real focusable link: Enter activates natively, Space is added
   by hand (links don't respond to it), and a visible focus ring marks it. */
function HeroCta({ href, movedRef, children }) {
  return (
    <AdLink
      href={href}
      draggable="false"
      className="btn-gold relative z-10 mt-4 px-5 py-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold sm:mt-6 sm:px-7 sm:py-2.5 sm:text-sm"
      onClick={(e) => {
        // Only a CONFIRMED drag suppresses the click — pointerdown alone never does
        if (movedRef?.current) e.preventDefault();
      }}
      onKeyDown={(e) => {
        // Links ignore Space natively — activate like a button
        if (e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') {
          e.preventDefault();
          e.currentTarget.click();
        }
      }}
    >
      {children}
      <ArrowLeftIcon />
    </AdLink>
  );
}

/* One slide. image_only → the artwork is the whole ad: no overlay text, no
   badge, no CTA, no darkening gradient; the full surface links out when a
   link is configured. image_with_overlay → only fields the admin explicitly
   filled are rendered (no fallbacks, no empty wrappers). */
function Slide({ ad, eager, movedRef }) {
  const { i18n } = useTranslation();
  const imageOnly = isImageOnly(ad);
  const hasImage = Boolean(ad.desktopImage || ad.mobileImage);
  const showCta = !imageOnly && ad.buttonText && ad.buttonLink;

  const surface = (
    <div className={`relative h-full w-full ${adBgClass(ad.background)}`}>
      <div className="absolute inset-0">
        <AdPicture ad={ad} eager={eager} />
      </div>
      {/* Readability gradient — only when text actually sits on a photo */}
      {!imageOnly && hasImage && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-night/85 via-night/35 to-transparent ltr:bg-gradient-to-r" />
      )}
      {!imageOnly && (
        // The track wrapper is physically LTR (drag math) — restore the
        // document direction for the slide CONTENT
        <div className="absolute inset-0 flex items-center" dir={i18n.dir()}>
          <div className="w-full px-6 sm:px-12 lg:px-16">
            <div className="max-w-xl">
              {ad.badge && (
                <span className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-night/60 px-3.5 py-1 text-xs font-black text-gold backdrop-blur-sm">
                  <SparklesIcon className="h-3.5 w-3.5" />
                  {ad.badge}
                </span>
              )}
              {ad.title && (
                <h2 className="text-2xl font-black leading-tight text-white drop-shadow sm:text-4xl lg:text-5xl">
                  {ad.title}
                </h2>
              )}
              {ad.subtitle && (
                <p className="mt-3 hidden max-w-lg text-sm leading-relaxed text-neutral-300 sm:block sm:text-base">
                  {ad.subtitle}
                </p>
              )}
              {showCta && (
                <HeroCta href={ad.buttonLink} movedRef={movedRef}>
                  {ad.buttonText}
                </HeroCta>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // With a visible CTA the button is the link (nested links are invalid).
  // Without one, the whole slide surface links out when a link exists.
  if (showCta || !ad.buttonLink) {
    return <div className="h-full w-full">{surface}</div>;
  }
  return (
    <AdLink
      href={ad.buttonLink}
      className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold"
      draggable="false"
      aria-label={ad.imageAlt || ad.title}
      onClick={(e) => {
        if (movedRef?.current) e.preventDefault();
      }}
    >
      {surface}
    </AdLink>
  );
}

/* Branded static hero shown when no hero ads are configured — the homepage
   never renders demo/placeholder ads. */
function HeroFallback() {
  const { t } = useTranslation('home');
  const { settings } = useSettings();
  return (
    <div className={`${FRAME} bg-gradient-to-b from-card to-night`}>
      <div className="pointer-events-none absolute inset-0 bg-grid-gold" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_50%_0%,rgba(212,175,55,0.14),transparent_70%)]" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="badge border border-gold/30 bg-gold/5 px-4 py-1.5 text-gold">
          <SparklesIcon className="h-3.5 w-3.5" />
          {t('hero.fallback.badge')}
        </span>
        <h1 className="max-w-2xl text-2xl font-black leading-tight text-white sm:text-4xl lg:text-5xl">
          {t('hero.fallback.title1')}
          <br />
          <span className="text-shimmer">{t('hero.fallback.title2')}</span>
        </h1>
        <p className="hidden max-w-xl text-neutral-400 sm:block">
          {t('hero.fallback.text', { siteName: settings.siteName })}
        </p>
        <LocaleLink to="/services" className="btn-gold mt-1 px-8 text-sm sm:text-base">
          {t('hero.fallback.cta')}
          <ArrowLeftIcon />
        </LocaleLink>
      </div>
    </div>
  );
}

export default function HeroSlider({ ads, loading }) {
  const { t } = useTranslation('home');
  const count = ads.length;
  // Track position inside the extended strip [last, ...ads, first]
  const [pos, setPos] = useState(1);
  const [animated, setAnimated] = useState(true);
  const [dragOffset, setDragOffset] = useState(0);
  const [hovered, setHovered] = useState(false);
  const hoverRef = useRef(false);
  const dragRef = useRef(null); // { pointerId, startX, active }
  const movedRef = useRef(false); // confirmed drag → suppress the click it produces
  const posRef = useRef(pos);
  posRef.current = pos;

  // A wrap that couldn't finish yet: after the instant (non-animated) snap
  // onto the real slide paints, this position is animated to on the next frame
  const pendingPosRef = useRef(null);

  const goTo = useCallback((next) => {
    // Any explicit navigation supersedes a still-queued wrap continuation —
    // a stale pending target must never fire on a later snap
    pendingPosRef.current = null;
    setAnimated(true);
    setPos(next);
  }, []);

  // Rapid swipes/clicks can navigate again BEFORE the previous transition
  // finished. Interrupting a transition fires transitioncancel (not
  // transitionend), so the clone→real snap never runs — without these guards
  // the position walks past the clones into empty track and every further
  // swipe shows blank space. Standing on a clone? Snap to its real twin
  // first (identical frame, invisible), then animate one more step.
  const next = useCallback(() => {
    const pos = posRef.current;
    if (pos >= count + 1) {
      setAnimated(false);
      setPos(pos - count);
      pendingPosRef.current = pos - count + 1;
      return;
    }
    goTo(pos + 1);
  }, [count, goTo]);
  const prev = useCallback(() => {
    const pos = posRef.current;
    if (pos <= 0) {
      setAnimated(false);
      setPos(pos + count);
      pendingPosRef.current = pos + count - 1;
      return;
    }
    goTo(pos - 1);
  }, [count, goTo]);

  // Autoplay — paused on hover, while dragging, in background tabs, and
  // disabled entirely for users who prefer reduced motion
  useEffect(() => {
    if (count < 2 || prefersReducedMotion()) return undefined;
    const id = setInterval(() => {
      if (!hoverRef.current && !dragRef.current && !document.hidden) next();
    }, AUTOPLAY_MS);
    return () => clearInterval(id);
  }, [count, next]);

  // True infinite loop: after sliding onto a clone, snap (without animation)
  // to the matching real slide — visually identical frames, so no jump.
  // Tolerant form (> / <) so any drift still lands back inside the strip.
  const handleTransitionEnd = () => {
    if (pos > count) {
      setAnimated(false);
      setPos(pos - count);
    } else if (pos < 1) {
      setAnimated(false);
      setPos(pos + count);
    }
  };
  useEffect(() => {
    if (!animated) {
      const raf = requestAnimationFrame(() => {
        setAnimated(true);
        // A queued wrap continues here: the snap frame has painted, now
        // animate the remaining single step
        if (pendingPosRef.current !== null) {
          setPos(pendingPosRef.current);
          pendingPosRef.current = null;
        }
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [animated]);

  // Pointer swipe (touch + mouse) — the track is physically LTR (dir="ltr"
  // wrapper) so drag math is direction-independent; slide CONTENT stays RTL.
  // Pointer capture is taken only AFTER the movement passes DRAG_THRESHOLD:
  // capturing on pointerdown retargets the click to the track and silently
  // kills every plain click/tap on the slide link and the CTA button.
  const onPointerDown = (e) => {
    if (count < 2) return;
    movedRef.current = false;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, active: false };
  };
  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      // Button released outside the track — never turn hover into a drag
      dragRef.current = null;
      setDragOffset(0);
      return;
    }
    const delta = e.clientX - drag.startX;
    if (!drag.active) {
      if (Math.abs(delta) < DRAG_THRESHOLD) return;
      drag.active = true;
      movedRef.current = true;
      try {
        e.currentTarget.setPointerCapture(drag.pointerId);
      } catch {
        // capture unavailable (pointer already gone) — swipe still tracks
      }
    }
    setDragOffset(delta);
  };
  const endDrag = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const delta = e.clientX - drag.startX;
    dragRef.current = null;
    setDragOffset(0);
    if (drag.active) {
      if (delta <= -SWIPE_THRESHOLD) next();
      else if (delta >= SWIPE_THRESHOLD) prev();
    }
    // The click this pointerup produces must still see "moved" — clear after
    setTimeout(() => {
      movedRef.current = false;
    }, 0);
  };

  if (loading) {
    return (
      <div className={`${FRAME} animate-pulse bg-card`}>
        <div className="absolute inset-0 flex items-center px-6 sm:px-12 lg:px-16">
          <div className="w-full max-w-xl space-y-4">
            <div className="h-6 w-24 rounded-full bg-white/10" />
            <div className="h-10 w-3/4 rounded-xl bg-white/10" />
            <div className="hidden h-4 w-1/2 rounded-lg bg-white/5 sm:block" />
          </div>
        </div>
      </div>
    );
  }

  if (!count) return <HeroFallback />;

  if (count === 1) {
    return (
      <section className={FRAME} aria-label={t('hero.carouselAria')}>
        <Slide ad={ads[0]} eager />
      </section>
    );
  }

  const extended = [ads[count - 1], ...ads, ads[0]];
  const activeIndex = (pos - 1 + count) % count;

  return (
    <section
      className={`${FRAME} group select-none`}
      dir="ltr"
      onMouseEnter={() => {
        hoverRef.current = true;
        setHovered(true);
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
        setHovered(false);
      }}
      aria-roledescription="carousel"
      aria-label={t('hero.carouselAria')}
    >
      <div
        className="flex h-full touch-pan-y"
        style={{
          transform: `translateX(calc(-${pos * 100}% + ${dragOffset}px))`,
          transition: animated && !dragRef.current ? 'transform 600ms ease' : 'none',
        }}
        onTransitionEnd={handleTransitionEnd}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(e) => {
          // A swipe that ended with pointer capture delivers its click here
          if (movedRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {extended.map((ad, i) => (
          <div key={`${ad._id}-${i}`} className="h-full w-full shrink-0">
            <Slide ad={ad} eager={i === 1} movedRef={movedRef} />
          </div>
        ))}
      </div>

      {/* Arrows — logical prev/next, visible on hover (always on touch) */}
      <button
        type="button"
        onClick={prev}
        aria-label={t('hero.prevAria')}
        className="absolute start-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-night/60 text-white opacity-70 backdrop-blur-sm transition hover:border-gold/40 hover:text-gold focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 sm:opacity-0 sm:group-hover:opacity-100"
      >
        <ChevronLeftIcon />
      </button>
      <button
        type="button"
        onClick={next}
        aria-label={t('hero.nextAria')}
        className="absolute end-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-night/60 text-white opacity-70 backdrop-blur-sm transition hover:border-gold/40 hover:text-gold focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 sm:opacity-0 sm:group-hover:opacity-100"
      >
        <ChevronRightIcon />
      </button>

      {/* Dots — the active one doubles as a small autoplay progress indicator */}
      <div className="absolute inset-x-0 bottom-3 z-10 flex justify-center gap-2">
        {ads.map((ad, i) => (
          <button
            key={ad._id}
            type="button"
            onClick={() => goTo(i + 1)}
            aria-label={t('hero.dotAria', { num: i + 1 })}
            className={`relative h-2 overflow-hidden rounded-full transition-all ${
              i === activeIndex ? 'w-8 bg-white/25' : 'w-2 bg-white/30 hover:bg-white/60'
            }`}
          >
            {i === activeIndex && (
              <span
                key={pos}
                className="absolute inset-y-0 start-0 animate-dot-fill rounded-full bg-gold"
                style={{
                  animationDuration: `${AUTOPLAY_MS}ms`,
                  animationPlayState: hovered ? 'paused' : 'running',
                }}
              />
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
