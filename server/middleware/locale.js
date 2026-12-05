// Request-locale resolution — the single place `req.locale` ('ar' | 'en')
// comes from. Precedence: explicit /en path prefix (SSR/SEO page requests) →
// X-Locale header (the SPA's api client) → ls_locale cookie → Accept-Language
// → Arabic, the site default.
const normalize = (value) => {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'en' || v.startsWith('en-')) return 'en';
  if (v === 'ar' || v.startsWith('ar-')) return 'ar';
  return null;
};

export function resolveLocale(req) {
  const path = String(req.path || req.originalUrl || '');
  if (path === '/en' || path.startsWith('/en/')) return 'en';
  return (
    normalize(typeof req.get === 'function' ? req.get('x-locale') : null) ||
    normalize(req.cookies?.ls_locale) ||
    normalize(
      String((typeof req.get === 'function' && req.get('accept-language')) || '').split(',')[0]
    ) ||
    'ar'
  );
}

export function localeMiddleware(req, res, next) {
  req.locale = resolveLocale(req);
  next();
}
