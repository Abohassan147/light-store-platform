// Server-side SEO layer for the SPA.
//
// The site is a static React/Vite bundle served by nginx; this module lets the
// Node app return that same index.html with the correct per-page <head>
// (title, description, canonical, Open Graph, Twitter, JSON-LD) already baked
// in — so crawlers and "View Source" see real content without running JS.
//
// It also serves /robots.txt and /sitemap.xml, and handles 404 (missing/
// deleted services), 301 (renamed slugs, trailing slash) at the HTML layer.
//
// Nothing here touches auth, Stripe, orders or the admin API — it only reads
// public data and returns HTML.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Service from '../models/Service.js';
import Category from '../models/Category.js';
import HomeGroup from '../models/HomeGroup.js';
import SiteSettings from '../models/SiteSettings.js';
import SitePolicy from '../models/SitePolicy.js';
import PortfolioItem from '../models/PortfolioItem.js';
import { buildPublicPricing } from './pricing.js';
import { stripeEnabled } from './stripe.js';
import { localizeDoc } from './localize.js';
import {
  SITE_URL,
  normalizePath,
  localePath,
  alternatesFor,
  renderHeadTags,
  homeSeo,
  servicesSeo,
  sectionSeo,
  serviceSeo,
  categorySeo,
  categoriesIndexSeo,
  portfolioSeo,
  portfolioItemSeo,
  portfolioItemPath,
  contactSeo,
  policySeo,
  noindexSeo,
  notFoundSeo,
} from './seo.js';

// --------------------------------------------------------------------------
// index.html template — read once, cached. CLIENT_DIST overrides the location.
// --------------------------------------------------------------------------
const DIST_DIR = process.env.CLIENT_DIST
  ? path.resolve(process.env.CLIENT_DIST)
  : path.resolve(fileURLToPath(new URL('../../client/dist', import.meta.url)));
const INDEX_PATH = path.join(DIST_DIR, 'index.html');

const SEO_START = '<!--seo-start-->';
const SEO_END = '<!--seo-end-->';

// Minimal safe fallback if the built index.html cannot be read (e.g. the
// client has not been built yet). The client still boots and hydrates <head>.
const FALLBACK_TEMPLATE = `<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${SEO_START}${SEO_END}
  </head>
  <body><div id="root"></div></body>
</html>`;

let templateCache = null;
function getTemplate() {
  if (templateCache) return templateCache;
  try {
    templateCache = fs.readFileSync(INDEX_PATH, 'utf8');
  } catch {
    templateCache = FALLBACK_TEMPLATE;
  }
  return templateCache;
}

// Replaces the marked block with freshly rendered head tags, and rewrites the
// <html lang dir> pair to the descriptor's locale so first paint (and
// crawlers) see the right direction before any JS runs. Falls back to
// injecting before </head> if the markers are missing.
export function injectSeo(template, seo) {
  const block = renderHeadTags(seo);
  const locale = seo?.locale === 'en' ? 'en' : 'ar';
  let html = template.replace(
    /<html\s+lang="[^"]*"\s+dir="[^"]*"/,
    `<html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`
  );
  const startIdx = html.indexOf(SEO_START);
  const endIdx = html.indexOf(SEO_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return (
      html.slice(0, startIdx + SEO_START.length) +
      '\n' + block + '\n    ' +
      html.slice(endIdx)
    );
  }
  return html.replace('</head>', `${block}\n  </head>`);
}

// --------------------------------------------------------------------------
// Small settings cache — HTML page loads are frequent; the singleton rarely
// changes. 60s TTL keeps Mongo load negligible without going stale for long.
// --------------------------------------------------------------------------
let settingsCache = { at: 0, value: null };
async function getSettings() {
  const now = Date.now();
  if (settingsCache.value && now - settingsCache.at < 60_000) return settingsCache.value;
  try {
    const doc = await SiteSettings.getSingleton();
    settingsCache = { at: now, value: doc.toPublicJSON() };
  } catch {
    settingsCache = { at: now, value: {} };
  }
  return settingsCache.value;
}

// --------------------------------------------------------------------------
// Route → SEO descriptor. Returns { status, seo } or { status: 301, redirect }.
// --------------------------------------------------------------------------
const POLICY_PATHS = {
  '/terms': 'terms',
  '/refund-policy': 'refund',
  '/privacy-policy': 'privacy',
  '/acceptable-use-policy': 'acceptable-use',
  '/support-policy': 'support',
  '/cookie-policy': 'cookies',
};

// Auth-gated / transactional areas — never indexed.
// Real pages that must LOAD (200 + noindex) but never be indexed. A path
// missing from here falls through to the 404 at the bottom of resolveSeo, so
// the page would not survive a direct visit or a refresh in production — the
// Vite dev server hides this by serving the SPA for every path.
const PRIVATE_PREFIXES = [
  '/admin', '/account', '/orders', '/checkout', '/payment', '/tickets', '/login', '/dashboard',
  '/cart', // covers /cart and /cart/checkout
];

function isPrivatePath(p) {
  return PRIVATE_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

// `pathname` is the BARE path (the /en prefix already stripped by the
// handler); `locale` decides titles, breadcrumbs, canonical and which
// language of the admin-entered content (lib/localize.js) feeds the head.
// Redirect paths returned from here are bare too — the handler re-prefixes.
export async function resolveSeo(pathname, locale = 'ar', { section } = {}) {
  const p = normalizePath(pathname);
  const settings = localizeDoc(await getSettings(), locale);

  if (p === '/') return { status: 200, seo: homeSeo({ settings, locale }) };
  if (p === '/services') {
    // `?section=<Arabic name>` is a real page for crawlers: a matching
    // HomeGroup gets its own head (admin-editable preview). Unknown values
    // fall back to the generic /services head, whose canonical drops the
    // query — junk params can never index as separate pages.
    const sectionName = String(section || '').trim();
    if (sectionName) {
      const group = await HomeGroup.findOne({ name: sectionName });
      if (group) {
        const cats = await Category.find({ group: group.name, visible: true })
          .select('name en')
          .sort({ sortOrder: 1, name: 1 });
        const localized = localizeDoc(group, locale);
        return {
          status: 200,
          seo: sectionSeo(
            { ...localized, displayName: localized.name },
            {
              settings,
              locale,
              key: group.name,
              categories: cats.map((c) => localizeDoc(c, locale)),
            }
          ),
        };
      }
    }
    return { status: 200, seo: servicesSeo({ settings, locale }) };
  }
  if (p === '/categories') return { status: 200, seo: categoriesIndexSeo({ settings, locale }) };
  if (p === '/portfolio') return { status: 200, seo: portfolioSeo({ settings, locale }) };
  if (p === '/contact') return { status: 200, seo: contactSeo({ settings, locale }) };

  if (POLICY_PATHS[p]) {
    const policy = await SitePolicy.findOne({ key: POLICY_PATHS[p], isActive: true }).select(
      'title content en'
    );
    return {
      status: policy ? 200 : 404,
      seo: policy
        ? policySeo(localizeDoc(policy, locale), p, { locale })
        : notFoundSeo(p, { locale }),
    };
  }

  // Order form is behind auth → noindex (must be checked before the service page)
  if (/^\/services\/[^/]+\/order$/.test(p)) return { status: 200, seo: noindexSeo(p, undefined, { locale }) };

  if (isPrivatePath(p)) return { status: 200, seo: noindexSeo(p, undefined, { locale }) };

  const serviceMatch = p.match(/^\/services\/([^/]+)$/);
  if (serviceMatch) {
    const slug = decodeURIComponent(serviceMatch[1]);
    const doc = await Service.findOne({ slug }).populate('category', 'name slug en');
    if (!doc) {
      const renamed = await Service.findOne({ slugHistory: slug }).select('slug');
      if (renamed) return { status: 301, redirect: `/services/${renamed.slug}` };
      return { status: 404, seo: notFoundSeo(p, { locale }) };
    }
    const localized = localizeDoc(doc, locale);
    if (localized.category) localized.category = localizeDoc(localized.category, locale);
    const pub = {
      ...localized,
      // SEO/JSON-LD prices are ALWAYS the USD base: rendered pages are
      // crawler-facing and cacheable, so they must not vary by the visitor's
      // presentment currency.
      ...buildPublicPricing(doc, { stripeEnabled, currency: 'usd' }),
    };
    return { status: 200, seo: serviceSeo(pub, { settings, locale }) };
  }

  const portfolioMatch = p.match(/^\/portfolio\/([^/]+)$/);
  if (portfolioMatch) {
    const slugOrId = decodeURIComponent(portfolioMatch[1]);
    let item = await PortfolioItem.findOne({ slug: slugOrId, visible: true });
    if (!item && /^[0-9a-fA-F]{24}$/.test(slugOrId)) {
      item = await PortfolioItem.findOne({ _id: slugOrId, visible: true });
    }
    if (!item) return { status: 404, seo: notFoundSeo(p, { locale }) };
    // Canonicalize id-URLs onto the slug once the item has one
    if (item.slug && slugOrId !== item.slug) {
      return { status: 301, redirect: portfolioItemPath(item) };
    }
    return { status: 200, seo: portfolioItemSeo(localizeDoc(item, locale), { settings, locale }) };
  }

  const catMatch = p.match(/^\/categories\/([^/]+)$/);
  if (catMatch) {
    const slug = decodeURIComponent(catMatch[1]);
    const category = await Category.findOne({ slug, visible: true });
    if (!category) return { status: 404, seo: notFoundSeo(p, { locale }) };
    const services = await Service.find({ category: category._id })
      .select('title slug image priceType available updatedAt en')
      .sort({ sortOrder: 1, createdAt: -1 });
    return {
      status: 200,
      seo: categorySeo(
        localizeDoc(category, locale),
        services.map((s) => localizeDoc(s, locale)),
        { settings, locale }
      ),
    };
  }

  return { status: 404, seo: notFoundSeo(p, { locale }) };
}

// --------------------------------------------------------------------------
// Express middleware: render HTML for public page requests.
// --------------------------------------------------------------------------
export async function seoPageHandler(req, res, next) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path === '/api') return next();

    // Static assets are served by nginx; if one ever falls through here, don't
    // answer it with an HTML page — let it 404 as a non-page.
    const lastSegment = req.path.split('/').pop() || '';
    const knownPageFile = req.path === '/robots.txt' || req.path === '/sitemap.xml';
    if (!knownPageFile && /\.[a-z0-9]{1,8}$/i.test(lastSegment)) return next();

    const queryIndex = req.originalUrl.indexOf('?');
    const rawQuery = queryIndex === -1 ? '' : req.originalUrl.slice(queryIndex);

    // Canonicalize trailing/duplicate slashes with a single 301
    const normalized = normalizePath(req.path);
    if (normalized !== req.path) {
      return res.redirect(301, normalized + rawQuery);
    }

    // The /en prefix selects the English tree; resolveSeo works on the BARE
    // path (redirects come back bare too and are re-prefixed below), so one
    // route table serves both languages and /en/en/… can never resolve.
    const isEn = normalized === '/en' || normalized.startsWith('/en/');
    const locale = isEn ? 'en' : 'ar';
    const barePath = isEn ? normalized.slice(3) || '/' : normalized;

    // The section filter is part of the page identity for /services — hand it
    // to the resolver so the section's own head is served (Discord/Google
    // fetch the URL with its query intact).
    let section = null;
    try {
      section = new URLSearchParams(rawQuery).get('section');
    } catch {
      // Malformed query — resolve as the plain page
    }

    const result = await resolveSeo(barePath, locale, { section });
    if (result.redirect) {
      return res.redirect(301, localePath(result.redirect, locale) + rawQuery);
    }

    const html = injectSeo(getTemplate(), result.seo);
    // HTML must revalidate on every load: it is the pointer to the hashed
    // asset filenames, and a cached copy keeps users on an old bundle after
    // a deploy. no-cache still allows ETag 304s — assets themselves are
    // immutable by filename and stay fully cacheable.
    res.set('Cache-Control', 'no-cache');
    res.status(result.status).type('html').send(html);
  } catch (err) {
    next(err);
  }
}

// --------------------------------------------------------------------------
// robots.txt — allow public pages, block private areas, point to the sitemap.
// robots.txt alone never guarantees de-indexing, so the private routes also
// carry a noindex robots meta tag via the rendered HTML (noindexSeo).
// --------------------------------------------------------------------------
export function robotsTxt() {
  // The private areas exist under BOTH trees ('/cart' and '/en/cart') and a
  // 'Disallow: /cart' pattern does not match the /en twin — every private
  // prefix is therefore disallowed explicitly for each tree. The rendered
  // HTML additionally carries noindex on all of them (isPrivatePath runs on
  // the /en-stripped path), so robots is the belt, the meta tag the braces.
  const privates = [
    '/admin', '/dashboard', '/account', '/cart', '/orders',
    '/checkout', '/payment', '/tickets', '/login',
  ];
  return [
    'User-agent: *',
    'Allow: /$',
    'Allow: /en$',
    'Allow: /services',
    'Allow: /categories',
    'Allow: /portfolio',
    'Allow: /contact',
    'Allow: /en/services',
    'Allow: /en/categories',
    'Allow: /en/portfolio',
    'Allow: /en/contact',
    ...privates.map((p) => `Disallow: ${p}`),
    ...privates.filter((p) => p !== '/admin').map((p) => `Disallow: /en${p}`),
    'Disallow: /*/order$',
    'Disallow: /en/*/order$',
    '',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    '',
  ].join('\n');
}

export function robotsHandler(req, res) {
  res.type('text/plain').send(robotsTxt());
}

// --------------------------------------------------------------------------
// sitemap.xml — public pages only. Never lists admin/account/order/checkout/
// ticket pages, and never lists private data. lastmod uses real timestamps.
// --------------------------------------------------------------------------
function isoDate(d) {
  const date = d ? new Date(d) : null;
  return date && !isNaN(date.getTime()) ? date.toISOString() : null;
}

// One BARE (unprefixed) public path → TWO <url> entries (the Arabic default
// and its /en twin), each carrying the same hreflang triple so Google pairs
// them whichever one it crawls first. Bare paths are collected in a Set
// before rendering, so a path can never be emitted twice.
function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function urlPair(barePath, lastmod, changefreq, priority, query = '') {
  const alternates = alternatesFor(barePath)
    .map(
      (a) =>
        `    <xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${xmlEscape(a.href + query)}"/>`
    )
    .join('\n');
  return ['ar', 'en'].map((locale) =>
    [
      '  <url>',
      `    <loc>${xmlEscape(SITE_URL + localePath(barePath, locale) + query)}</loc>`,
      alternates,
      lastmod ? `    <lastmod>${lastmod}</lastmod>` : null,
      changefreq ? `    <changefreq>${changefreq}</changefreq>` : null,
      priority ? `    <priority>${priority}</priority>` : null,
      '  </url>',
    ]
      .filter(Boolean)
      .join('\n')
  );
}

export async function buildSitemap() {
  const [services, categories, portfolio, groups] = await Promise.all([
    Service.find().select('slug updatedAt').sort({ updatedAt: -1 }),
    Category.find({ visible: true }).select('slug updatedAt').sort({ sortOrder: 1 }),
    PortfolioItem.find({ visible: true }).select('slug updatedAt').sort({ sortOrder: 1 }),
    HomeGroup.find().select('name updatedAt').sort({ name: 1 }),
  ]);

  const seen = new Set();
  const entries = [];
  const push = (barePath, lastmod, changefreq, priority, query = '') => {
    const p = normalizePath(barePath) + query;
    if (seen.has(p)) return;
    seen.add(p);
    entries.push(...urlPair(normalizePath(barePath), lastmod, changefreq, priority, query));
  };

  push('/', null, 'daily', '1.0');
  push('/services', null, 'daily', '0.9');
  push('/categories', null, 'weekly', '0.7');
  push('/portfolio', null, 'weekly', '0.6');
  push('/contact', null, 'monthly', '0.5');

  // Storefront sections — /services filtered by ?section=, each with its own
  // server-rendered head (resolveSeo above)
  for (const group of groups) {
    push('/services', isoDate(group.updatedAt), 'weekly', '0.8', `?section=${encodeURIComponent(group.name)}`);
  }
  for (const cat of categories) {
    push(`/categories/${cat.slug}`, isoDate(cat.updatedAt), 'weekly', '0.7');
  }
  for (const svc of services) {
    push(`/services/${svc.slug}`, isoDate(svc.updatedAt), 'weekly', '0.8');
  }
  for (const proj of portfolio) {
    push(portfolioItemPath(proj), isoDate(proj.updatedAt), 'monthly', '0.5');
  }

  // Public legal pages
  for (const legal of ['/terms', '/refund-policy', '/privacy-policy', '/acceptable-use-policy', '/support-policy', '/cookie-policy']) {
    push(legal, null, 'yearly', '0.3');
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`;
}

export async function sitemapHandler(req, res, next) {
  try {
    const xml = await buildSitemap();
    res.type('application/xml').send(xml);
  } catch (err) {
    next(err);
  }
}
