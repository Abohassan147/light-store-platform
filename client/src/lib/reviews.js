/* Pure review/rating display logic — no React, no I/O, unit-testable with
   plain node:test (same reason lib/serviceForm.js and lib/homeCatalog.js
   exist). The components in components/reviews/ stay thin renderers.

   i18n note: the review-count label moved into the `services` namespace as
   t('reviews.count', { count }) plural keys — the old reviewCountLabel()
   helper was removed with all its consumers updated. */

import { formatDate } from './dates.js';

// {5: n, 4: n, ...} + total → rows for the distribution bars, 5→1, with
// integer percentages that always sum to exactly 100 when total > 0
// (largest-remainder rounding — naive rounding can show 99% or 101%).
export function distributionRows(distribution = {}, total = 0) {
  const stars = [5, 4, 3, 2, 1];
  const counts = stars.map((s) => Math.max(0, Number(distribution?.[s]) || 0));
  const sum = Number(total) > 0 ? Number(total) : counts.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    return stars.map((s, i) => ({ stars: s, count: counts[i], percent: 0 }));
  }
  const exact = counts.map((c) => (c * 100) / sum);
  const floored = exact.map(Math.floor);
  let leftover = 100 - floored.reduce((a, b) => a + b, 0);
  // Hand the missing points to the rows with the largest remainders
  const order = exact
    .map((value, i) => ({ i, frac: value - floored[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (leftover <= 0) break;
    floored[i] += 1;
    leftover -= 1;
  }
  return stars.map((s, i) => ({ stars: s, count: counts[i], percent: floored[i] }));
}

// soldCountLabel was removed: the sold counter now renders through the
// common:sold.count_* plural keys (lib/soldCount.js) in both languages.

// Review-card date in the active locale ("15 مارس 2026" / "March 15, 2026");
// '' for a missing/invalid value
export function formatReviewDate(value) {
  return formatDate(value, { year: 'numeric', month: 'long', day: 'numeric' });
}

// Submission-form check, mirroring the server's rules (routes/reviews.js):
// integer rating 1..5, comment optional but capped at 1000 chars.
// Returns an i18n KEY in the `services` namespace (the consuming form
// translates it with t()), or '' when valid.
export function reviewFormIssue({ rating, comment = '' } = {}) {
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) {
    return 'reviews.form.issueRating';
  }
  if (String(comment).length > 1000) {
    return 'reviews.form.issueComment';
  }
  return '';
}
