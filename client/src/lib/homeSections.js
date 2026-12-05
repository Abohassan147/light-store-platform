/* Global homepage product allocation.

   Every storefront section (explorer "مقترحة لك", deals, best sellers,
   latest, per-category rows) used to filter the same /api/services payload
   independently, so one featured + discounted service showed up in four or
   five sections at once. This module builds ALL section lists in the visible
   display order through one shared allocator: once a service is assigned to
   a section, every later section skips it and falls through to its next
   eligible service. Sections simply render fewer cards when the catalog has
   no unique replacements — never placeholders, never repeats.

   Scope: homepage PRODUCT cards only. Ads (hero, rails, mid-page banners,
   category spotlights), the worlds/category cards and portfolio items never
   pass through the allocator. Pure functions, no React — deterministic for
   the same input (Strict Mode double-renders produce identical lists), and
   input arrays are never mutated. */

/* Stable identity of a service: database id first, slug only as fallback.
   Titles are deliberately NOT used (different products may share names).
   Returns null when the service has no usable identity at all. */
export function serviceKey(service) {
  if (!service || typeof service !== 'object') return null;
  const id = service._id ?? service.id;
  if (id !== undefined && id !== null && String(id) !== '') return `id:${String(id)}`;
  if (service.slug) return `slug:${String(service.slug)}`;
  return null;
}

function categoryKey(service) {
  const cat = service?.category;
  if (!cat) return '';
  if (typeof cat === 'object') return String(cat._id ?? cat.slug ?? cat.name ?? '');
  return String(cat);
}

/* Deterministic category-balanced interleave: keeps each category's own
   (admin) order but cycles across categories in order of first appearance,
   so a general row never opens with four near-identical cards from one
   category while others are available. No randomness — same input, same
   output on every render. */
export function roundRobinByCategory(list) {
  const items = Array.isArray(list) ? list : [];
  const groups = new Map();
  for (const s of items) {
    const key = categoryKey(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  if (groups.size <= 1) return [...items];
  const buckets = [...groups.values()];
  const out = [];
  for (let round = 0; out.length < items.length; round += 1) {
    for (const bucket of buckets) {
      if (round < bucket.length) out.push(bucket[round]);
    }
  }
  return out;
}

/* One allocator is shared while building a single homepage snapshot.
   take() returns a NEW array of up to `limit` services from `list` that are
   identifiable, not yet allocated anywhere, and unique within the list —
   then marks the returned ones (only those) as allocated. */
export function createAllocator() {
  const allocated = new Set();

  function isAllocated(service) {
    const key = serviceKey(service);
    return key !== null && allocated.has(key);
  }

  function take(list, { limit = Infinity, diversify = false } = {}) {
    const seen = new Set();
    const eligible = [];
    for (const s of Array.isArray(list) ? list : []) {
      const key = serviceKey(s);
      if (!key || allocated.has(key) || seen.has(key)) continue;
      seen.add(key);
      eligible.push(s);
    }
    const ordered = diversify ? roundRobinByCategory(eligible) : eligible;
    const picked = ordered.slice(0, limit === Infinity ? undefined : limit);
    for (const s of picked) allocated.add(serviceKey(s));
    return picked;
  }

  return { take, isAllocated };
}

export const RECOMMENDED_LIMIT = 18;
export const LATEST_LIMIT = 12;
export const MAX_CATEGORY_ROWS = 3;
export const MIN_CATEGORY_ROW_ITEMS = 2;

/* Builds every homepage product section in visible display order:
     1. explorer "مقترحة لك" (featured first, then newest — category-balanced)
     2. عروض وتخفيضات (active discounts — category-balanced)
     3. منتجات مميّزة (the admin `featured` flag — category-balanced)
     4. وصل حديثاً (strictly newest first — chronological order kept)
     5. per-category rows (largest remaining categories first)
   The explorer's other tabs (الكل / per-category) are browse-the-catalog
   views shown one at a time on user action, so they stay complete. */
export function buildHomeSections(services, categories, options = {}) {
  const {
    recommendedLimit = RECOMMENDED_LIMIT,
    latestLimit = LATEST_LIMIT,
    maxCategoryRows = MAX_CATEGORY_ROWS,
    minCategoryRowItems = MIN_CATEGORY_ROW_ITEMS,
  } = options;

  const list = Array.isArray(services) ? services : [];
  const cats = Array.isArray(categories) ? categories : [];
  const available = list.filter((s) => s && typeof s === 'object' && s.available !== false);

  // With a small catalog a fixed explorer limit would swallow every unique
  // service and starve all later sections into hiding. Cap the "greedy"
  // sections at roughly a third of the live catalog (still at least one
  // visible row) so uniqueness spreads across the page instead of collapsing
  // it into a single carousel. Purely size-based → still deterministic.
  const adaptive = (base, floor) =>
    Math.min(base, Math.max(floor, Math.ceil(available.length / 3)));

  const featured = available.filter((s) => s.featured);
  const newest = [...available].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );

  const alloc = createAllocator();

  // Explorer "مقترحة لك" draws from the non-featured newest first: featured
  // services have their own dedicated row below ("منتجات مميّزة"), so pulling
  // them into the explorer would strip that row bare. Featured items remain
  // as overflow filler when the non-featured supply runs short.
  const nonFeatured = newest.filter((s) => !s.featured);
  const recommended = alloc.take([...nonFeatured, ...featured], {
    limit: adaptive(recommendedLimit, 6),
    diversify: true,
  });
  const deals = alloc.take(
    available.filter((s) => s.discountInfo?.active),
    { diversify: true }
  );
  const bestSellers = alloc.take(featured, { diversify: true });
  const latest = alloc.take(newest, { limit: adaptive(latestLimit, 4) });

  // Rank category rows by how many UNIQUE services each still has left, so a
  // category emptied by the sections above never claims one of the row slots.
  const categoryRows = cats
    .map((cat) => {
      const remaining = available.filter(
        (s) => s.category?.slug === cat.slug && serviceKey(s) && !alloc.isAllocated(s)
      );
      return { cat, remaining, count: new Set(remaining.map(serviceKey)).size };
    })
    .filter((row) => row.count >= minCategoryRowItems)
    .sort((a, b) => b.count - a.count)
    .slice(0, maxCategoryRows)
    .map(({ cat, remaining }) => ({ cat, items: alloc.take(remaining) }))
    .filter((row) => row.items.length >= minCategoryRowItems);

  return { recommended, deals, bestSellers, latest, categoryRows };
}
