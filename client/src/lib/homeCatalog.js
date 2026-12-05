/* Full-catalog homepage builder.

   The homepage shows the WHOLE storefront, organized like a department
   store: categories that share an admin-defined `group` ("قسم الديسكورد",
   "قسم الألعاب", …) are rendered together under one large divider banner,
   in admin sortOrder; categories without a group follow as standalone
   sections. Every available service appears exactly ONCE — inside its own
   category's carousel — so the catalog is complete with no repetition.

   Pure functions, no React, never mutates inputs. */

import { serviceKey } from './homeSections.js';

/* Groups visible categories preserving the admin order (the API already
   sorts by sortOrder): a group's position = its first category's position.
   Returns [{ title, categories: [{ cat, items }] }]; `title` is '' for the
   trailing standalone (ungrouped) sections. Categories with no available
   services are skipped entirely — no empty carousels. */
export function buildHomeCatalog(categories, services) {
  const cats = Array.isArray(categories) ? categories : [];
  const list = Array.isArray(services) ? services : [];

  // Available services per category slug, deduplicated by id (a service can
  // only ever belong to one category, so the whole page stays repeat-free)
  const byCategory = new Map();
  const seen = new Set();
  for (const s of list) {
    if (!s || typeof s !== 'object' || s.available === false) continue;
    const key = serviceKey(s);
    const slug = s.category?.slug;
    if (!slug || !key || seen.has(key)) continue;
    seen.add(key);
    if (!byCategory.has(slug)) byCategory.set(slug, []);
    byCategory.get(slug).push(s);
  }

  const sections = [];
  const groupIndex = new Map();
  for (const cat of cats) {
    const items = byCategory.get(cat.slug) || [];
    if (!items.length) continue;
    // `title` is the Arabic join key (matches HomeGroup.name and ?section=);
    // `display` is what gets rendered — the server's localized groupDisplay.
    const title = String(cat.group || '').trim();
    const display = String(cat.groupDisplay || '').trim() || title;
    if (!title) {
      sections.push({ title: '', display: '', categories: [{ cat, items }] });
      continue;
    }
    if (groupIndex.has(title)) {
      groupIndex.get(title).categories.push({ cat, items });
    } else {
      const section = { title, display, categories: [{ cat, items }] };
      groupIndex.set(title, section);
      sections.push(section);
    }
  }
  return sections;
}

/* Active-discount services (the "عروض وتخفيضات" spotlight row, now at the
   BOTTOM of the page — a parting offer after the visitor has browsed the
   catalog, rather than the first thing they see). */
export function activeDeals(services) {
  const seen = new Set();
  const out = [];
  for (const s of Array.isArray(services) ? services : []) {
    const key = serviceKey(s);
    if (!s || s.available === false || !s.discountInfo?.active || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/* Admin-flagged featured services (the TOP spotlight row).

   Same contract as activeDeals: a curated highlight whose items still appear
   in their own category carousel below, so the catalog stays complete. Both
   rows are deduplicated by identity, so one service can never repeat inside
   a single row — but a service that is both featured AND discounted appears
   in both rows by design, exactly as a shop puts its best seller in the
   window and on the sale table. */
export function featuredServices(services) {
  const seen = new Set();
  const out = [];
  for (const s of Array.isArray(services) ? services : []) {
    const key = serviceKey(s);
    if (!s || s.available === false || !s.featured || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}
