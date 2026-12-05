// Locale-aware date/time formatting for the storefront — the single place
// customer-facing dates are rendered. The active locale is pushed in by
// LocaleShell (setDateLocale) rather than imported from i18n: this module
// must stay dependency-free so pure libs (lib/reviews.js) and node:test can
// import it without dragging the i18next/JSON stack along.

let activeLocale = 'ar-EG'; // Arabic site default

export function setDateLocale(locale) {
  activeLocale = locale === 'en' ? 'en-US' : 'ar-EG';
}

export function formatDate(value, { locale, ...options } = {}) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale || activeLocale, options);
}

export function formatTime(value, { locale, ...options } = {}) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(locale || activeLocale, options);
}
