/* Shared, pure filtering/sorting logic for the services catalogue.
   Used by the Services page (and unit tests) — never mutates input arrays.

   Price filtering rule (documented behavior):
   - No price filter → ALL pricing types are shown (fixed / starts_from /
     quote) — quote-only services never disappear by default.
   - Price filter active → only services with a numeric public price
     (displayFinalPrice: fixed = effective price after any active discount,
     starts_from = its minimum) inside the range are shown. Quote-only
     services have no number to compare, so they are excluded while a price
     filter is active; the page surfaces that count as a hint instead of
     silently hiding them.
   - An inverted range (min > max) is normalized to [max, min] — the filter
     never errors out. */

/* Options carry i18n KEYS (namespace `services`), not display text — the
   consuming components translate at render time with t(labelKey). This file
   stays framework-free and unit-testable. */
export const SORT_OPTIONS = [
  { value: 'recommended', labelKey: 'filters.sortRecommended' },
  { value: 'newest', labelKey: 'filters.sortNewest' },
  { value: 'price_asc', labelKey: 'filters.sortPriceAsc' },
  { value: 'price_desc', labelKey: 'filters.sortPriceDesc' },
  { value: 'discount', labelKey: 'filters.sortDiscount' },
];

export const PRICING_TYPES = [
  { value: '', labelKey: 'filters.pricingAll' },
  { value: 'fixed', labelKey: 'filters.pricingFixed' },
  { value: 'starts_from', labelKey: 'filters.pricingStartsFrom' },
  { value: 'quote', labelKey: 'filters.pricingQuote' },
];

const SORT_VALUES = new Set(SORT_OPTIONS.map((o) => o.value));
const PRICING_VALUES = new Set(PRICING_TYPES.map((o) => o.value).filter(Boolean));

/* Public numeric price used for range filtering and price sorting.
   null → the service has no comparable number (quote-only or legacy). */
export function effectivePrice(service) {
  const n = service?.displayFinalPrice;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function parsePrice(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/* URLSearchParams (or plain object) → validated filter state. Unknown or
   malformed values fall back to safe defaults so shared/bookmarked URLs
   can never break the page. */
export function parseFilters(params) {
  const get = (key) =>
    typeof params?.get === 'function' ? params.get(key) : (params?.[key] ?? null);
  const pricingType = get('pricingType') || '';
  const sort = get('sort') || '';
  return {
    q: (get('q') || '').trim(),
    // Big storefront section (Category.group). Widest level: it matches every
    // category inside it — the caller resolves the membership and passes it as
    // `sectionSlugs`, since a service only carries its own category.
    section: (get('section') || '').trim(),
    category: get('category') || '',
    minPrice: parsePrice(get('minPrice')),
    maxPrice: parsePrice(get('maxPrice')),
    pricingType: PRICING_VALUES.has(pricingType) ? pricingType : '',
    deals: get('deals') === '1',
    featured: get('featured') === '1',
    availableOnly: get('available') === '1',
    sort: SORT_VALUES.has(sort) ? sort : 'recommended',
  };
}

export const DEFAULT_FILTERS = Object.freeze(parseFilters(null));

/* True when any filter beyond the default state is active (sort excluded —
   sorting alone isn't "filtering"). */
export function hasActiveFilters(f) {
  return Boolean(
    f.q ||
      f.section ||
      f.category ||
      f.minPrice !== null ||
      f.maxPrice !== null ||
      f.pricingType ||
      f.deals ||
      f.featured ||
      f.availableOnly
  );
}

function priceRange(f) {
  if (f.minPrice === null && f.maxPrice === null) return null;
  const lo = f.minPrice ?? 0;
  const hi = f.maxPrice ?? Infinity;
  return lo <= hi ? [lo, hi] : [hi, lo]; // normalize inverted input
}

function matchesQuery(service, q) {
  const needle = q.toLowerCase();
  return [service.title, service.shortDescription, service.category?.name]
    .filter(Boolean)
    .some((text) => String(text).toLowerCase().includes(needle));
}

/* Applies every active filter; returns a NEW array (input untouched).
   `sectionSlugs` lists the category slugs belonging to the selected section
   (the caller knows the category→section mapping). An unknown section
   therefore matches nothing rather than silently matching everything. */
export function applyFilters(services, filters, { sectionSlugs = [] } = {}) {
  const list = Array.isArray(services) ? services : [];
  const f = { ...DEFAULT_FILTERS, ...filters };
  const range = priceRange(f);
  return list.filter((s) => {
    if (!s || typeof s !== 'object') return false;
    if (f.section && !sectionSlugs.includes(s.category?.slug)) return false;
    if (f.category && s.category?.slug !== f.category) return false;
    if (f.q && !matchesQuery(s, f.q)) return false;
    if (f.pricingType && (s.priceType || 'quote') !== f.pricingType) return false;
    if (f.deals && !s.discountInfo?.active) return false;
    if (f.featured && !s.featured) return false;
    if (f.availableOnly && s.available === false) return false;
    if (range) {
      const price = effectivePrice(s);
      if (price === null || price < range[0] || price > range[1]) return false;
    }
    return true;
  });
}

/* How many quote-only services the active price filter excluded — surfaced
   as a hint so they never vanish "mysteriously". */
export function quoteExcludedCount(services, filters, options = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  if (!priceRange(f)) return 0;
  const withoutPrice = applyFilters(
    services,
    { ...f, minPrice: null, maxPrice: null },
    options
  );
  return withoutPrice.filter((s) => effectivePrice(s) === null).length;
}

/* Categories grouped by their section, in the admin's own order.
   Returns [{ section, display, categories: [...] }]; `section` is '' for
   categories that belong to no section (rendered as a plain flat list by the
   caller). `section` is the Arabic join/URL key on every locale — `display`
   is what gets RENDERED (the server's localized groupDisplay when present). */
export function groupCategoriesBySection(categories) {
  const list = Array.isArray(categories) ? categories : [];
  const order = [];
  const index = new Map();
  for (const cat of list) {
    if (!cat) continue;
    const section = String(cat.group || '').trim();
    if (!index.has(section)) {
      const entry = {
        section,
        display: String(cat.groupDisplay || '').trim() || section,
        categories: [],
      };
      index.set(section, entry);
      order.push(entry);
    }
    index.get(section).categories.push(cat);
  }
  // Sectionless categories always come last, after the real sections
  return [...order.filter((e) => e.section), ...order.filter((e) => !e.section)];
}

/* Stable, non-mutating sort. 'recommended' preserves the API's admin order
   (sortOrder from the server). Services without a numeric price sort last
   in both price directions; non-discounted last in 'discount'. */
export function sortServices(services, sort) {
  const list = Array.isArray(services) ? [...services] : [];
  if (sort === 'newest') {
    return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }
  if (sort === 'price_asc' || sort === 'price_desc') {
    const dir = sort === 'price_asc' ? 1 : -1;
    return list.sort((a, b) => {
      const pa = effectivePrice(a);
      const pb = effectivePrice(b);
      if (pa === null && pb === null) return 0;
      if (pa === null) return 1;
      if (pb === null) return -1;
      return (pa - pb) * dir;
    });
  }
  if (sort === 'discount') {
    return list.sort(
      (a, b) => (b.discountInfo?.percent || 0) - (a.discountInfo?.percent || 0)
    );
  }
  return list; // recommended → admin order as returned by the API
}

/* Services per category slug (for sidebar counts). */
export function countByCategory(services) {
  const counts = {};
  for (const s of Array.isArray(services) ? services : []) {
    const slug = s?.category?.slug;
    if (slug) counts[slug] = (counts[slug] || 0) + 1;
  }
  return counts;
}
