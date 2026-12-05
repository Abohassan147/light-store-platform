/* Sold-count presentation: one normalization rule + one localized label.
   Replaces the removed Arabic-only soldCountLabel from lib/reviews.js.

   The plural CATEGORY choice belongs entirely to i18next/CLDR — the catalog
   carries complete templates (common:sold.count_one/_two/_few/_many/_other,
   Arabic keeping every historical form byte-identical) and this module never
   picks a form by hand.

   Contract preserved from the old helper and both consumers: zero (or any
   invalid/negative/NaN input) means "no sales history" → '' → the component
   renders nothing. */

export function normalizeSoldCount(value) {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The explicit `common:` prefix makes the call correct whatever namespace the
// caller's t() was created with (ServiceTile lives in `home`).
export function soldCountText(soldTotal, t) {
  const n = normalizeSoldCount(soldTotal);
  return n === 0 ? '' : t('common:sold.count', { count: n });
}
