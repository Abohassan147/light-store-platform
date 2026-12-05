import { useCallback, useEffect, useRef, useState } from 'react';
import { pickCardTarget, deltaToAlign } from '../../lib/carouselMath';

/* Shared logic for the horizontal rails on the homepage (category tabs +
   service-card track): RTL-aware arrow state, mouse drag-to-scroll with a
   real threshold, and click suppression after a confirmed drag.

   RTL notes (modern Chrome/Firefox/Safari): in a dir=rtl scroll container
   scrollLeft starts at 0 and goes NEGATIVE as the content advances, so
   |scrollLeft| is the progress in both directions. "forward" always means
   "reveal more content" (visually LEFT in RTL, RIGHT in LTR). */

const DRAG_THRESHOLD = 8; // px of movement before a press counts as a drag

export default function useRailScroll() {
  const railRef = useRef(null);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const dragRef = useRef(null); // { pointerId, startX, startScroll, active, prevSnap }
  const draggedRef = useRef(false); // true from confirmed-drag until after its click

  const update = useCallback(() => {
    const el = railRef.current;
    if (!el) {
      setCanBack(false);
      setCanForward(false);
      return;
    }
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const progress = Math.min(max, Math.abs(el.scrollLeft));
    setCanBack(max > 4 && progress > 4);
    setCanForward(max > 4 && progress < max - 4);
  }, []);

  // Re-measure on viewport resizes and whenever the rail's content resizes
  // (tab switches, data loading) — the arrows must appear/disappear with the
  // actual overflow, not with a render guess.
  useEffect(() => {
    update();
    const el = railRef.current;
    window.addEventListener('resize', update);
    // Native listener: scroll must re-measure the arrows on EVERY source of
    // movement (drag, wheel, smooth scrollBy, touch momentum)
    el?.addEventListener('scroll', update, { passive: true });
    let ro = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(el);
      for (const child of el.children) ro.observe(child);
    }
    return () => {
      window.removeEventListener('resize', update);
      el?.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  });

  const isRtl = () => {
    const el = railRef.current;
    return el ? getComputedStyle(el).direction === 'rtl' : true;
  };

  // Re-measure while a smooth scroll settles — belt-and-braces for
  // environments where programmatic scrolls deliver no scroll events
  const updateSoon = useCallback(() => {
    for (const ms of [50, 200, 450, 800]) setTimeout(update, ms);
  }, [update]);

  const smoothBehavior = () =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth';

  // dir: 'forward' reveals more content, 'back' returns toward the start.
  // Viewport-sized paging — used by rails whose items are small/varied (tabs).
  const scrollByDir = (dir) => {
    const el = railRef.current;
    if (!el) return;
    const amount = Math.max(el.clientWidth * 0.85, 160);
    const sign = dir === 'forward' ? 1 : -1;
    el.scrollBy({ left: (isRtl() ? -1 : 1) * sign * amount, behavior: smoothBehavior() });
    updateSoon();
  };

  // Card-exact navigation for product tracks: one arrow click aligns the
  // NEXT (or previous) complete card to the track's inline start, measured
  // from the real DOM — card width + gap included, never a guessed pixel
  // amount. All math is direction-agnostic: offsets are computed from the
  // inline-start edge (right edge in RTL, left in LTR), so the same logic
  // serves both directions; the browser clamps overshoot at the real ends.
  const scrollByCard = (dir) => {
    const el = railRef.current;
    if (!el || !el.children.length) return;
    const rtl = isRtl();
    const box = el.getBoundingClientRect();
    const starts = Array.from(el.children, (child) => {
      const r = child.getBoundingClientRect();
      return rtl ? box.right - r.right : r.left - box.left;
    });
    const styles = getComputedStyle(el);
    const pad =
      parseFloat(rtl ? styles.scrollPaddingRight : styles.scrollPaddingLeft) ||
      parseFloat(rtl ? styles.paddingRight : styles.paddingLeft) ||
      0;
    const target = pickCardTarget(starts, pad, dir);
    if (target === -1) return;
    const delta = deltaToAlign(starts, target, pad);
    el.scrollBy({ left: (rtl ? -1 : 1) * delta, behavior: smoothBehavior() });
    updateSoon();
  };

  // Mouse drag-to-scroll. Touch is NOT handled here — the rail scrolls
  // natively (default touch-action, so a vertical swipe that starts on a
  // card still scrolls the page). Pointer capture is taken only once the movement
  // passes the threshold: capturing on pointerdown would retarget the click
  // to the rail and silently kill every plain click on links inside it.
  const onPointerDown = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = railRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startScroll: el.scrollLeft,
      active: false,
      prevSnap: '',
    };
    draggedRef.current = false;
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    const el = railRef.current;
    if (!drag || !el) return;
    // Button released outside the rail (no capture yet) — never turn a plain
    // hover-over into a scroll
    if (e.buttons === 0) {
      endDrag();
      return;
    }
    const delta = e.clientX - drag.startX;
    if (!drag.active) {
      if (Math.abs(delta) < DRAG_THRESHOLD) return;
      drag.active = true;
      draggedRef.current = true;
      // CSS scroll-snap fights per-pixel scrollLeft updates — pause it
      drag.prevSnap = el.style.scrollSnapType;
      el.style.scrollSnapType = 'none';
      try {
        el.setPointerCapture(drag.pointerId);
      } catch {
        // capture unsupported — dragging still works while the pointer stays inside
      }
    }
    el.scrollLeft = drag.startScroll - delta;
    update();
  };

  const endDrag = () => {
    const drag = dragRef.current;
    const el = railRef.current;
    if (!drag) return;
    if (drag.active && el) {
      el.style.scrollSnapType = drag.prevSnap;
      try {
        el.releasePointerCapture(drag.pointerId);
      } catch {
        // already released
      }
    }
    dragRef.current = null;
    updateSoon();
    // The click this pointerup produces must still see "dragged" — clear after
    setTimeout(() => {
      draggedRef.current = false;
    }, 0);
  };

  // A confirmed drag must never count as a click on a card/tab inside the rail
  const onClickCapture = (e) => {
    if (draggedRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return {
    railRef,
    canBack,
    canForward,
    hasOverflow: canBack || canForward,
    update,
    updateSoon,
    scrollByDir,
    scrollByCard,
    railHandlers: {
      onScroll: update,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onClickCapture,
      // Links/images inside the rail must never start a native HTML
      // drag-and-drop — it fires pointercancel and kills the scroll drag,
      // so the rail would only be draggable from its empty padding
      onDragStart: (e) => e.preventDefault(),
    },
  };
}
