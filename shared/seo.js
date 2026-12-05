// Central SEO helpers — the single source of truth for titles, descriptions,
// canonical URLs, Open Graph / Twitter cards and JSON-LD structured data.
//
// Pure and dependency-free (no Node, no DOM) so the SAME module runs on both
// sides: server/lib/seo.js and client/src/lib/seo.js are thin re-exports of
// this file. The server renders descriptors into the initial HTML
// (lib/seoRender.js); the client re-applies them to <head> on SPA navigation
// (components/Seo.jsx + lib/head.js).
//
// Absolute rule: the official origin is the apex, NEVER www.

export const SITE_URL = 'https://lightbuy.cloud';
export const SITE_NAME = 'LIGHT STORE';
export const SITE_ALT_NAME = 'متجر الضوء';
export const SITE_LOCALE = 'ar_AR';

export const DEFAULT_TITLE = 'LIGHT STORE | خدمات رقمية، FiveM، Discord ومواقع';
export const DEFAULT_DESCRIPTION =
  'متجر خدمات رقمية احترافية يقدم برمجة سيرفرات وسكربتات FiveM، بوتات Discord، تصميم مواقع، موشن جرافيك، ألعاب Steam وخدمات رقمية متنوعة.';

// ---------------------------------------------------------------------------
// Locale metadata. Arabic is the default; the English tree lives under /en
// with the SAME slugs (only the prefix differs — hreflang carries the
// language signal). The legacy Arabic constants above stay exported for
// backward compatibility.
// ---------------------------------------------------------------------------

export const LOCALE_META = {
  ar: {
    ogLocale: 'ar_AR',
    lang: 'ar',
    altName: SITE_ALT_NAME,
    defaultTitle: DEFAULT_TITLE,
    defaultDescription: DEFAULT_DESCRIPTION,
    bc: {
      home: 'الرئيسية',
      services: 'الخدمات',
      categories: 'الأقسام',
      portfolio: 'أعمالنا',
      contact: 'تواصل معنا',
      policies: 'السياسات',
    },
  },
  en: {
    ogLocale: 'en_US',
    lang: 'en',
    altName: 'Light Store',
    defaultTitle: 'LIGHT STORE | Digital Services, FiveM, Discord & Websites',
    defaultDescription:
      'Professional digital services store: FiveM server & script development, Discord bots, website design, motion graphics, Steam games and more.',
    bc: {
      home: 'Home',
      services: 'Services',
      categories: 'Categories',
      portfolio: 'Our Work',
      contact: 'Contact Us',
      policies: 'Policies',
    },
  },
};

const localeMeta = (locale) => LOCALE_META[locale === 'en' ? 'en' : 'ar'];

// '/services/x' → '/en/services/x' for the English tree ('/' → '/en')
export function localePath(path, locale) {
  const p = normalizePath(path);
  if (locale !== 'en') return p;
  return p === '/' ? '/en' : `/en${p}`;
}

// hreflang set for one bare (unprefixed) path. x-default points at the
// Arabic default, matching the store's primary audience.
export function alternatesFor(path) {
  const p = normalizePath(path);
  return [
    { hreflang: 'ar', href: SITE_URL + p },
    { hreflang: 'en', href: SITE_URL + localePath(p, 'en') },
    { hreflang: 'x-default', href: SITE_URL + p },
  ];
}

// Query params that must never appear in a canonical URL (tracking / campaign)
const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'ref', 'referrer', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'msclkid',
  'mc_cid', 'mc_eic', 'yclid', '_ga',
]);

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

// Strips HTML tags and decodes the handful of entities that show up in the
// admin's rich text, then collapses whitespace — safe plain text for meta.
export function stripHtml(input) {
  return String(input || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// Word-safe truncation for meta descriptions — never cuts a word in half,
// appends an ellipsis only when it actually shortened the text.
export function truncate(input, max = 160) {
  const text = String(input || '').trim();
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const base = (lastSpace > max * 0.5 ? slice.slice(0, lastSpace) : slice).trim();
  return `${base}…`;
}

// Escapes a value for use inside an HTML attribute or text node.
export function escapeHtml(input) {
  return String(input == null ? '' : input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------
// URL helpers — canonical always on the apex, no www, no tracking params
// ---------------------------------------------------------------------------

// Normalizes a path: leading slash, collapsed duplicate slashes, and no
// trailing slash except for the root.
export function normalizePath(path) {
  let p = String(path || '/');
  const q = p.search(/[?#]/);
  if (q !== -1) p = p.slice(0, q);
  if (!p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

// Absolute canonical URL for a path (query/hash dropped entirely).
export function canonical(path) {
  return SITE_URL + normalizePath(path);
}

// Turns any image reference into an absolute https URL (S3/external URLs pass
// through untouched; site-relative paths get the apex origin).
export function absoluteUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('//')) return `https:${u}`;
  return SITE_URL + (u.startsWith('/') ? u : `/${u}`);
}

// Removes only tracking params from a query string, keeping meaningful ones.
// Returns a leading-'?' string or '' when nothing is left.
export function stripTrackingQuery(search) {
  const raw = String(search || '').replace(/^\?/, '');
  if (!raw) return '';
  const kept = raw
    .split('&')
    .filter(Boolean)
    .filter((pair) => !TRACKING_PARAMS.has(decodeURIComponent(pair.split('=')[0]).toLowerCase()));
  return kept.length ? `?${kept.join('&')}` : '';
}

// ---------------------------------------------------------------------------
// Structured data (JSON-LD) builders
// ---------------------------------------------------------------------------

export function organizationSchema({ settings = {}, logo } = {}) {
  const sameAs = Object.values(settings.socialLinks || {})
    .map((v) => String(v || '').trim())
    .filter((v) => /^https?:\/\//i.test(v));
  const schema = {
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: SITE_NAME,
    alternateName: SITE_ALT_NAME,
    url: `${SITE_URL}/`,
  };
  const logoUrl = absoluteUrl(logo || settings.logoGifUrl);
  if (logoUrl) schema.logo = logoUrl;
  if (sameAs.length) schema.sameAs = sameAs;
  const email = String(settings.supportEmail || '').trim();
  if (email) {
    schema.contactPoint = {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email,
      areaServed: 'Worldwide',
      availableLanguage: ['Arabic', 'English'],
    };
  }
  return schema;
}

export function websiteSchema(locale = 'ar') {
  return {
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: SITE_NAME,
    alternateName: localeMeta(locale).altName,
    url: `${SITE_URL}/`,
    inLanguage: localeMeta(locale).lang,
    publisher: { '@id': `${SITE_URL}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_URL}/services?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

// [{ name, path }] → BreadcrumbList. The last item may omit path (current page).
export function breadcrumbSchema(items = []) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      ...(item.path ? { item: canonical(item.path) } : {}),
    })),
  };
}

// TRUTHFULNESS RULE (do not weaken): aggregateRating is built from REAL
// approved reviews only — never from the admin's baselineRating* marketing
// credit. The storefront may display the blended figure; the structured data
// may not: an invented rating in JSON-LD is exactly the kind of markup Google
// hands out manual penalties for. Accepts both shapes this builder sees: the
// raw doc fields (ratingSum/ratingCount, server render) and the public
// payload's schemaRating (client mirror). Returns null when there are no
// real reviews — the schema then simply carries no rating at all.
function realAggregateRating(service) {
  let average = null;
  let count = 0;
  if (service.schemaRating && Number(service.schemaRating.count) > 0) {
    average = Number(service.schemaRating.average);
    count = Math.trunc(Number(service.schemaRating.count));
  } else {
    count = Math.max(0, Math.trunc(Number(service.ratingCount) || 0));
    if (count > 0) {
      const sum = Math.max(0, Number(service.ratingSum) || 0);
      average = Math.round(Math.min(5, Math.max(1, sum / count)) * 10) / 10;
    }
  }
  if (!(count > 0) || !Number.isFinite(average)) return null;
  return {
    '@type': 'AggregateRating',
    ratingValue: average,
    reviewCount: count,
    bestRating: 5,
    worstRating: 1,
  };
}

// Out of stock for schema purposes: the admin switch OR a tracked stock that
// ran out. Handles the raw doc (server) and the public payload (client).
function schemaOutOfStock(service) {
  if (service.available === false) return true;
  if (service.purchasable === false) return true;
  // Public-payload shape first: it has no raw counters, so the raw branch
  // below would misread it as empty
  if (service.stock?.enabled === true) return service.stock.inStock === false;
  if (service.stockEnabled === true) {
    const remaining =
      Math.max(0, Number(service.stockQuantity) || 0) -
      Math.max(0, Number(service.stockReserved) || 0);
    return remaining <= 0;
  }
  return false;
}

// A published service → Product+Offer (fixed price with a real amount) or
// Service (quote / starts_from). Never invents a price, rating or review.
export function serviceSchema(service, locale = 'ar') {
  const name = service.title;
  const description = serviceMetaDescription(service, locale);
  const image = absoluteUrl(service.seoImage || service.image);
  const url = SITE_URL + localePath(`/services/${service.slug}`, locale);
  const categoryName = service.category?.name;
  const aggregateRating = realAggregateRating(service);
  const availability = schemaOutOfStock(service)
    ? 'https://schema.org/OutOfStock'
    : 'https://schema.org/InStock';

  const finalPrice =
    service.displayFinalPrice != null ? Number(service.displayFinalPrice) : null;
  const currency = String(service.currency || 'usd').toUpperCase();
  const isFixedPriced = service.priceType === 'fixed' && finalPrice != null && finalPrice > 0;

  const base = {
    name,
    description,
    url,
    ...(image ? { image } : {}),
    ...(categoryName ? { category: categoryName } : {}),
    brand: { '@type': 'Brand', name: SITE_NAME },
  };

  if (isFixedPriced) {
    return {
      '@type': 'Product',
      ...base,
      ...(aggregateRating ? { aggregateRating } : {}),
      offers: {
        '@type': 'Offer',
        price: finalPrice,
        priceCurrency: currency,
        availability,
        url,
        seller: { '@id': `${SITE_URL}/#organization` },
      },
    };
  }

  // Quote / starts_from → Service. A starts_from price is expressed as an
  // offer with a minimum price, without pretending it's the final amount.
  const schema = {
    '@type': 'Service',
    ...base,
    serviceType: categoryName || 'Digital service',
    provider: { '@id': `${SITE_URL}/#organization` },
    areaServed: 'Worldwide',
    ...(aggregateRating ? { aggregateRating } : {}),
  };
  if (service.priceType === 'starts_from' && finalPrice != null && finalPrice > 0) {
    schema.offers = {
      '@type': 'Offer',
      priceCurrency: currency,
      priceSpecification: {
        '@type': 'PriceSpecification',
        minPrice: finalPrice,
        priceCurrency: currency,
      },
      availability,
      url,
    };
  }
  return schema;
}

// Category archive → CollectionPage + an ItemList of its services.
export function categorySchema(category, services = [], locale = 'ar') {
  return {
    '@type': 'CollectionPage',
    name: category.seoTitle || `${category.name} | ${SITE_NAME}`,
    description: categoryMetaDescription(category, services, locale),
    url: SITE_URL + localePath(`/categories/${category.slug}`, locale),
    isPartOf: { '@id': `${SITE_URL}/#website` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: services.length,
      itemListElement: services.slice(0, 50).map((s, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: SITE_URL + localePath(`/services/${s.slug}`, locale),
        name: s.title,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// Per-entity meta description helpers (shared by head + JSON-LD)
// ---------------------------------------------------------------------------

export function serviceMetaDescription(service, locale = 'ar') {
  const custom = String(service.seoDescription || '').trim();
  if (custom) return truncate(custom, 160);
  const source = service.shortDescription || service.fullDescription || '';
  return truncate(stripHtml(source), 160) || localeMeta(locale).defaultDescription;
}

export function categoryMetaDescription(category, services = [], locale = 'ar') {
  const custom = String(category.seoDescription || category.description || '').trim();
  if (custom) return truncate(stripHtml(custom), 160);
  const count = services.length;
  const text =
    locale === 'en'
      ? `Browse ${category.name} services at ${SITE_NAME}${count ? ` — ${count} services` : ''}: order directly and track your request with our team through delivery.`
      : `تصفّح خدمات ${category.name} في ${SITE_NAME}${count ? ` — ${count} خدمة` : ''}: اطلب مباشرة وتابع تنفيذ طلبك من فريقنا حتى التسليم.`;
  return truncate(text, 160);
}

// ---------------------------------------------------------------------------
// Page SEO builders — each returns a normalized descriptor consumed by both
// the server head renderer and the client <Seo> component.
// { title, description, canonical, robots, image, ogType, keywords, jsonLd[] }
// ---------------------------------------------------------------------------

function withDefaults(seo) {
  const locale = seo?.locale === 'en' ? 'en' : 'ar';
  const meta = localeMeta(locale);
  const base = {
    title: meta.defaultTitle,
    description: meta.defaultDescription,
    canonical: canonical('/'),
    robots: 'index, follow',
    image: '',
    ogType: 'website',
    keywords: '',
    jsonLd: [],
    locale,
    alternates: null,
    ...seo,
  };
  // Builders pass the BARE (unprefixed) `path`; the locale decides the
  // canonical URL, and indexable pages advertise their hreflang pair.
  if (base.path) {
    base.canonical = SITE_URL + localePath(base.path, locale);
    if (String(base.robots).startsWith('index')) base.alternates = alternatesFor(base.path);
    delete base.path;
  }
  return base;
}

export function homeSeo({ settings = {}, locale = 'ar' } = {}) {
  const meta = localeMeta(locale);
  return withDefaults({
    locale,
    title: meta.defaultTitle,
    description: meta.defaultDescription,
    path: '/',
    image: absoluteUrl(settings.logoGifUrl),
    jsonLd: [organizationSchema({ settings }), websiteSchema(locale)],
  });
}

export function servicesSeo({ settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  return withDefaults({
    locale,
    title:
      locale === 'en'
        ? `All Digital Services | ${SITE_NAME}`
        : `جميع الخدمات الرقمية | ${SITE_NAME}`,
    description:
      locale === 'en'
        ? 'Explore every LIGHT STORE digital service: FiveM development, Discord bots, website design & development, motion graphics, Steam games and more — order directly in a few simple steps.'
        : 'استعرض جميع خدمات LIGHT STORE الرقمية: برمجة FiveM، بوتات Discord، تصميم وتطوير المواقع، الموشن جرافيك، ألعاب Steam والمزيد — اطلب مباشرة بخطوات بسيطة.',
    path: '/services',
    image: absoluteUrl(settings.logoGifUrl),
    jsonLd: [
      breadcrumbSchema([
        { name: bc.home, path: '/' },
        { name: bc.services },
      ]),
    ],
  });
}

export function serviceSeo(service, { settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  const title = String(service.seoTitle || '').trim() || `${service.title} | ${SITE_NAME}`;
  const image = absoluteUrl(service.seoImage || service.image || settings.logoGifUrl);
  const crumbs = [{ name: bc.home, path: '/' }, { name: bc.services, path: '/services' }];
  if (service.category?.name && service.category?.slug) {
    crumbs.push({ name: service.category.name, path: `/categories/${service.category.slug}` });
  }
  crumbs.push({ name: service.title });
  return withDefaults({
    locale,
    title,
    description: serviceMetaDescription(service, locale),
    path: `/services/${service.slug}`,
    image,
    ogType: 'product',
    keywords: String(service.seoKeywords || '').trim(),
    jsonLd: [serviceSchema(service, locale), breadcrumbSchema(crumbs)],
  });
}

export function categorySeo(category, services = [], { settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  const title =
    String(category.seoTitle || '').trim() ||
    (locale === 'en'
      ? `${category.name} Services | ${SITE_NAME}`
      : `خدمات ${category.name} | ${SITE_NAME}`);
  return withDefaults({
    locale,
    title,
    description: categoryMetaDescription(category, services, locale),
    path: `/categories/${category.slug}`,
    image: absoluteUrl(services[0]?.image || settings.logoGifUrl),
    keywords: String(category.seoKeywords || '').trim(),
    jsonLd: [
      categorySchema(category, services, locale),
      breadcrumbSchema([
        { name: bc.home, path: '/' },
        { name: bc.services, path: '/services' },
        { name: category.name },
      ]),
    ],
  });
}

/* SEO for one storefront SECTION (HomeGroup) — the /services page filtered by
   `?section=<Arabic name>`. The section has no path of its own: the query IS
   the page identity, so the canonical and hreflang pair carry it (withDefaults
   would strip it, hence the explicit canonical/alternates here). `key` is the
   raw Arabic join name exactly as it appears in the URL — callers pass it
   separately because `group` may arrive localized (name already English). */
export function sectionSeo(group = {}, { settings = {}, locale = 'ar', key, categories = [] } = {}) {
  const bc = localeMeta(locale).bc;
  const arabicKey = String(key || group.name || '').trim();
  const display = String(group.displayName || group.name || arabicKey).trim();
  const query = `?section=${encodeURIComponent(arabicKey)}`;
  const title = String(group.seoTitle || '').trim() || `${display} | ${SITE_NAME}`;
  const catNames = categories.map((c) => String(c?.name || '').trim()).filter(Boolean);
  const custom = stripHtml(String(group.seoDescription || '').trim());
  const fallback =
    locale === 'en'
      ? `Browse ${display} at ${SITE_NAME}${catNames.length ? ` — ${catNames.join(', ')}` : ''}: order directly and track your request with our team through delivery.`
      : `تصفّح ${display} في ${SITE_NAME}${catNames.length ? ` — ${catNames.join('، ')}` : ''}: اطلب مباشرة وتابع تنفيذ طلبك من فريقنا حتى التسليم.`;
  return withDefaults({
    locale,
    title,
    description: truncate(custom || fallback, 160),
    canonical: SITE_URL + localePath('/services', locale) + query,
    alternates: alternatesFor('/services').map((a) => ({ ...a, href: a.href + query })),
    image: absoluteUrl(group.image || settings.logoGifUrl),
    keywords: String(group.seoKeywords || '').trim(),
    jsonLd: [
      breadcrumbSchema([
        { name: bc.home, path: '/' },
        { name: bc.services, path: '/services' },
        { name: display },
      ]),
    ],
  });
}

export function categoriesIndexSeo({ settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  return withDefaults({
    locale,
    title: locale === 'en' ? `Service Categories | ${SITE_NAME}` : `أقسام الخدمات | ${SITE_NAME}`,
    description:
      locale === 'en'
        ? 'Browse LIGHT STORE service categories: FiveM, Discord, web development, Steam games, motion graphics and more — pick the right category for your project.'
        : 'تصفّح أقسام خدمات LIGHT STORE: FiveM، Discord، تطوير المواقع، ألعاب Steam، الموشن جرافيك والمزيد — اختر القسم المناسب لمشروعك.',
    path: '/categories',
    image: absoluteUrl(settings.logoGifUrl),
    jsonLd: [
      breadcrumbSchema([{ name: bc.home, path: '/' }, { name: bc.categories }]),
    ],
  });
}

export function portfolioSeo({ settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  return withDefaults({
    locale,
    title: locale === 'en' ? `Our Previous Work | ${SITE_NAME}` : `أعمالنا السابقة | ${SITE_NAME}`,
    description:
      locale === 'en'
        ? 'A curated selection of LIGHT STORE projects: FiveM development, Discord bots, websites and designs — see the quality of our delivery before you order.'
        : 'مجموعة مختارة من أعمال LIGHT STORE السابقة في برمجة FiveM، بوتات Discord، المواقع والتصاميم — شاهد جودة التنفيذ قبل أن تطلب.',
    path: '/portfolio',
    image: absoluteUrl(settings.logoGifUrl),
    jsonLd: [breadcrumbSchema([{ name: bc.home, path: '/' }, { name: bc.portfolio }])],
  });
}

/* Public identifier of a portfolio project: slug when present, else the id
   (records created before the slug field existed). */
export function portfolioItemPath(item) {
  return `/portfolio/${item.slug || item._id}`;
}

export function portfolioItemSeo(item, { settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  const path = portfolioItemPath(item);
  const summary =
    item.shortDescription ||
    item.description ||
    (locale === 'en'
      ? `${item.title} — a sample of ${SITE_NAME}'s work.`
      : `مشروع ${item.title} — نموذج من أعمال ${SITE_NAME}.`);
  return withDefaults({
    locale,
    title:
      locale === 'en' ? `${item.title} | ${SITE_NAME} Work` : `${item.title} | أعمال ${SITE_NAME}`,
    description: truncate(stripHtml(summary), 160),
    path,
    image: absoluteUrl(item.image || settings.logoGifUrl),
    ogType: 'article',
    jsonLd: [
      {
        '@type': 'CreativeWork',
        name: item.title,
        url: SITE_URL + localePath(path, locale),
        ...(item.image ? { image: absoluteUrl(item.image) } : {}),
        ...(item.category ? { genre: item.category } : {}),
        ...(item.projectDate
          ? { dateCreated: new Date(item.projectDate).toISOString().slice(0, 10) }
          : {}),
        author: { '@id': `${SITE_URL}/#organization` },
      },
      breadcrumbSchema([
        { name: bc.home, path: '/' },
        { name: bc.portfolio, path: '/portfolio' },
        { name: item.title },
      ]),
    ],
  });
}

export function contactSeo({ settings = {}, locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  return withDefaults({
    locale,
    title: locale === 'en' ? `Contact Us | ${SITE_NAME}` : `تواصل معنا | ${SITE_NAME}`,
    description:
      locale === 'en'
        ? 'Reach the LIGHT STORE team on Discord or by email — we help you pick the right service, request a quote, or follow up on your order.'
        : 'تواصل مع فريق LIGHT STORE عبر Discord أو البريد — نساعدك في اختيار الخدمة المناسبة، طلب عرض سعر، أو متابعة طلبك.',
    path: '/contact',
    image: absoluteUrl(settings.logoGifUrl),
    jsonLd: [breadcrumbSchema([{ name: bc.home, path: '/' }, { name: bc.contact }])],
  });
}

export function policySeo(policy, path, { locale = 'ar' } = {}) {
  const bc = localeMeta(locale).bc;
  const fallbackTitle = locale === 'en' ? `Policies | ${SITE_NAME}` : `السياسات | ${SITE_NAME}`;
  const title = policy?.title ? `${policy.title} | ${SITE_NAME}` : fallbackTitle;
  const fallbackDescription =
    locale === 'en'
      ? `${policy?.title || 'Legal policies'} of the ${SITE_NAME} store.`
      : `${policy?.title || 'السياسات القانونية'} الخاصة بمتجر ${SITE_NAME}.`;
  // The /en policy page may still be showing Arabic content (no translation
  // yet) — path stripping in seoRender hands us the BARE path either way.
  return withDefaults({
    locale,
    title,
    description: truncate(stripHtml(policy?.content) || fallbackDescription, 160),
    path: normalizePath(path).replace(/^\/en(?=\/|$)/, '') || '/',
    jsonLd: [
      breadcrumbSchema([
        { name: bc.home, path: '/' },
        { name: policy?.title || bc.policies },
      ]),
    ],
  });
}

// Private / auth-gated pages (admin, account, orders, checkout, login…) — kept
// out of the index entirely. No alternates: noindex pages advertise nothing.
export function noindexSeo(path, title = `${SITE_NAME}`, { locale = 'ar' } = {}) {
  return withDefaults({
    locale,
    title,
    canonical: SITE_URL + normalizePath(path),
    robots: 'noindex, nofollow',
    jsonLd: [],
  });
}

export function notFoundSeo(path = '/404', { locale = 'ar' } = {}) {
  return withDefaults({
    locale,
    title: locale === 'en' ? `Page Not Found | ${SITE_NAME}` : `الصفحة غير موجودة | ${SITE_NAME}`,
    description:
      locale === 'en'
        ? 'The page you are looking for does not exist or has moved.'
        : 'الصفحة التي تبحث عنها غير موجودة أو تم نقلها.',
    canonical: SITE_URL + normalizePath(path),
    robots: 'noindex, follow',
    jsonLd: [],
  });
}

// ---------------------------------------------------------------------------
// Server-side head renderer — turns a SEO descriptor into the HTML tag block
// injected into the document <head>. Client mirrors this in the DOM.
// ---------------------------------------------------------------------------

function tag(str) {
  return `    ${str}`;
}

export function renderHeadTags(seo) {
  const s = withDefaults(seo);
  const meta = localeMeta(s.locale);
  const otherOg = s.locale === 'en' ? LOCALE_META.ar.ogLocale : LOCALE_META.en.ogLocale;
  const hasImage = !!s.image;
  const lines = [];
  lines.push(tag(`<title>${escapeHtml(s.title)}</title>`));
  lines.push(tag(`<meta name="description" content="${escapeHtml(s.description)}" />`));
  if (s.keywords) lines.push(tag(`<meta name="keywords" content="${escapeHtml(s.keywords)}" />`));
  lines.push(tag(`<link rel="canonical" href="${escapeHtml(s.canonical)}" />`));
  lines.push(tag(`<meta name="robots" content="${escapeHtml(s.robots)}" />`));

  // hreflang pair — indexable pages only (alternates is null on noindex)
  for (const alt of s.alternates || []) {
    lines.push(
      tag(`<link rel="alternate" hreflang="${escapeHtml(alt.hreflang)}" href="${escapeHtml(alt.href)}" />`)
    );
  }

  // Open Graph
  lines.push(tag(`<meta property="og:type" content="${escapeHtml(s.ogType)}" />`));
  lines.push(tag(`<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`));
  lines.push(tag(`<meta property="og:locale" content="${escapeHtml(meta.ogLocale)}" />`));
  if (s.alternates) {
    lines.push(tag(`<meta property="og:locale:alternate" content="${escapeHtml(otherOg)}" />`));
  }
  lines.push(tag(`<meta property="og:title" content="${escapeHtml(s.title)}" />`));
  lines.push(tag(`<meta property="og:description" content="${escapeHtml(s.description)}" />`));
  lines.push(tag(`<meta property="og:url" content="${escapeHtml(s.canonical)}" />`));
  if (hasImage) lines.push(tag(`<meta property="og:image" content="${escapeHtml(s.image)}" />`));

  // Twitter — always the COMPACT card, image or not. Discord is where the
  // store's links actually get shared, and it sizes the embed off this tag:
  // summary_large_image renders a full-width banner under the text, summary a
  // small thumbnail beside it. The thumbnail is the house style for every
  // link. twitter:image below still carries the image in both cases.
  lines.push(tag(`<meta name="twitter:card" content="summary" />`));
  lines.push(tag(`<meta name="twitter:title" content="${escapeHtml(s.title)}" />`));
  lines.push(tag(`<meta name="twitter:description" content="${escapeHtml(s.description)}" />`));
  if (hasImage) lines.push(tag(`<meta name="twitter:image" content="${escapeHtml(s.image)}" />`));

  // JSON-LD — one graph document keeps entities cross-referenced by @id
  const graph = (s.jsonLd || []).filter(Boolean);
  if (graph.length) {
    const doc = { '@context': 'https://schema.org', '@graph': graph };
    const json = JSON.stringify(doc).replace(/</g, '\\u003c');
    // data-seo lets the client <Seo> component find and replace this graph on
    // in-app navigation instead of stacking a second one.
    lines.push(tag(`<script type="application/ld+json" data-seo="1">${json}</script>`));
  }

  return lines.join('\n');
}
