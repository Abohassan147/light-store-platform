// Tiny dependency-free document <head> manager. Upserts the singleton SEO
// tags (title, description, canonical, robots, Open Graph, Twitter) in place —
// so navigating between pages updates them without ever stacking duplicates —
// and swaps the JSON-LD graph (tagged data-seo) as a unit.
//
// This reconciles with whatever the server already injected on first paint:
// the same selectors match the server tags and update them, rather than adding
// a second copy.

import { SITE_NAME, LOCALE_META } from './seo.js';

function upsertMeta(attr, key, content) {
  if (content == null || content === '') {
    // Remove a stale tag from a previous page rather than leaving it behind
    const stale = document.head.querySelector(`meta[${attr}="${key}"]`);
    if (stale) stale.remove();
    return;
  }
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel, href) {
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!href) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

// hreflang alternates are replaced as a unit — stale pairs from the previous
// page must never survive a navigation.
function applyAlternates(alternates) {
  document.head
    .querySelectorAll('link[rel="alternate"][hreflang]')
    .forEach((n) => n.remove());
  for (const alt of alternates || []) {
    const el = document.createElement('link');
    el.setAttribute('rel', 'alternate');
    el.setAttribute('hreflang', alt.hreflang);
    el.setAttribute('href', alt.href);
    document.head.appendChild(el);
  }
}

export function applyHead(seo) {
  if (!seo || typeof document === 'undefined') return;

  const locale = seo.locale === 'en' ? 'en' : 'ar';
  const ogLocale = LOCALE_META[locale].ogLocale;
  const ogAlternate = locale === 'en' ? LOCALE_META.ar.ogLocale : LOCALE_META.en.ogLocale;

  if (seo.title) document.title = seo.title;
  upsertMeta('name', 'description', seo.description);
  upsertMeta('name', 'keywords', seo.keywords);
  upsertMeta('name', 'robots', seo.robots || 'index, follow');
  upsertLink('canonical', seo.canonical);
  applyAlternates(seo.alternates);

  // Open Graph
  upsertMeta('property', 'og:type', seo.ogType || 'website');
  upsertMeta('property', 'og:site_name', SITE_NAME);
  upsertMeta('property', 'og:locale', ogLocale);
  upsertMeta('property', 'og:locale:alternate', seo.alternates ? ogAlternate : '');
  upsertMeta('property', 'og:title', seo.title);
  upsertMeta('property', 'og:description', seo.description);
  upsertMeta('property', 'og:url', seo.canonical);
  upsertMeta('property', 'og:image', seo.image);

  // Twitter
  // Always the compact card — same decision, same reason as shared/seo.js
  upsertMeta('name', 'twitter:card', 'summary');
  upsertMeta('name', 'twitter:title', seo.title);
  upsertMeta('name', 'twitter:description', seo.description);
  upsertMeta('name', 'twitter:image', seo.image);

  // JSON-LD — replace the whole graph (server + client both tag with data-seo)
  document.head.querySelectorAll('script[type="application/ld+json"][data-seo]').forEach((n) => n.remove());
  const graph = (seo.jsonLd || []).filter(Boolean);
  if (graph.length) {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute('data-seo', '1');
    script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
    document.head.appendChild(script);
  }
}
