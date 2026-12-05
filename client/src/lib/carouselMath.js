/* Pure math for one-card-per-click carousel navigation.

   The hook (useRailScroll) measures the DOM and converts everything into a
   direction-agnostic coordinate space before calling these helpers:

     start[i] = inline-start offset of card i relative to the viewport's
                inline-start edge, in px. 0 = the card sits exactly at the
                viewport start; positive = further into the unseen content;
                negative = already scrolled past.

   In RTL the inline-start edge is the RIGHT edge, in LTR the left edge —
   the caller does that mapping (via getBoundingClientRect), so the logic
   here is identical for both directions and unit-testable without a DOM. */

/* Index of the card an arrow click should align to the viewport start
   (at `pad`, the scroll-padding offset), or -1 when there is nothing to do.

   forward → the first card whose start edge lies beyond the aligned
   position (the next not-fully-revealed card).
   back    → the closest previous card, i.e. the last card whose start edge
   lies before the aligned position.

   A partially scrolled track therefore FIRST re-aligns to a whole card
   (never stops on half a card), then advances exactly one card per click. */
export function pickCardTarget(starts, pad, dir, tol = 2) {
  if (!Array.isArray(starts) || starts.length === 0) return -1;
  if (dir === 'forward') {
    for (let i = 0; i < starts.length; i += 1) {
      if (starts[i] > pad + tol) return i;
    }
    return -1;
  }
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    if (starts[i] < pad - tol) return i;
  }
  return -1;
}

/* Scroll delta (in the same direction-agnostic space: positive = advance
   toward unseen content) that puts card `index` at the aligned position.
   The browser clamps overshoot at the real scroll limits. */
export function deltaToAlign(starts, index, pad) {
  if (index < 0 || index >= starts.length) return 0;
  return starts[index] - pad;
}
