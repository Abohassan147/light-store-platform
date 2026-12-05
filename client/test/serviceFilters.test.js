import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFilters,
  applyFilters,
  sortServices,
  effectivePrice,
  quoteExcludedCount,
  hasActiveFilters,
  countByCategory,
  groupCategoriesBySection,
  DEFAULT_FILTERS,
  SORT_OPTIONS,
  PRICING_TYPES,
} from '../src/lib/serviceFilters.js';

let seq = 0;
function svc(overrides = {}) {
  seq += 1;
  return {
    _id: `s${seq}`,
    title: `خدمة ${seq}`,
    shortDescription: 'وصف قصير',
    category: { slug: 'discord', name: 'ديسكورد' },
    priceType: 'fixed',
    displayFinalPrice: 20,
    available: true,
    featured: false,
    createdAt: new Date(2026, 0, seq).toISOString(),
    ...overrides,
  };
}

function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.keys(v).forEach((k) => deepFreeze(v[k]));
  }
  return v;
}

const catalogue = () => [
  svc({ title: 'بوت ديسكورد احترافي', displayFinalPrice: 15 }),
  svc({ title: 'موقع متجر', category: { slug: 'web', name: 'مواقع' }, displayFinalPrice: 120 }),
  svc({
    title: 'تصميم شعار',
    category: { slug: 'design', name: 'تصاميم' },
    priceType: 'quote',
    displayFinalPrice: null,
  }),
  svc({
    title: 'سكربت FiveM',
    category: { slug: 'fivem', name: 'FiveM' },
    priceType: 'starts_from',
    displayFinalPrice: 50,
  }),
  svc({
    title: 'نيترو ديسكورد',
    displayFinalPrice: 8,
    featured: true,
    discountInfo: { active: true, percent: 25 },
  }),
  svc({ title: 'خدمة موقوفة', available: false, displayFinalPrice: 30 }),
];

/* ---------- option constants (i18n contract) ---------- */

test('SORT_OPTIONS / PRICING_TYPES carry i18n keys, not display text', () => {
  // The UI translates labelKey with t() in the `services` namespace — the
  // constants themselves must never carry language-specific strings again.
  assert.deepEqual(
    SORT_OPTIONS.map((o) => o.value),
    ['recommended', 'newest', 'price_asc', 'price_desc', 'discount']
  );
  assert.deepEqual(
    PRICING_TYPES.map((o) => o.value),
    ['', 'fixed', 'starts_from', 'quote']
  );
  for (const opt of [...SORT_OPTIONS, ...PRICING_TYPES]) {
    assert.match(opt.labelKey, /^filters\.[A-Za-z]+$/, 'labelKey is a filters.* i18n key');
    assert.equal(opt.label, undefined, 'no hardcoded label text');
  }
});

/* ---------- URL parsing ---------- */

test('parseFilters reads URLSearchParams and rejects malformed values', () => {
  const p = new URLSearchParams(
    'q= discord &category=web&minPrice=10&maxPrice=abc&pricingType=fixed&sort=price_asc&deals=1'
  );
  const f = parseFilters(p);
  assert.equal(f.q, 'discord');
  assert.equal(f.category, 'web');
  assert.equal(f.minPrice, 10);
  assert.equal(f.maxPrice, null, 'non-numeric price is ignored');
  assert.equal(f.pricingType, 'fixed');
  assert.equal(f.sort, 'price_asc');
  assert.equal(f.deals, true);
  const bad = parseFilters(new URLSearchParams('sort=hack&pricingType=free&minPrice=-5'));
  assert.equal(bad.sort, 'recommended');
  assert.equal(bad.pricingType, '');
  assert.equal(bad.minPrice, null);
});

test('URL round-trip restores identical filter state (sharing/back-forward)', () => {
  const p = new URLSearchParams('q=بوت&category=discord&minPrice=5&maxPrice=40&featured=1');
  assert.deepEqual(parseFilters(p), parseFilters(new URLSearchParams(p.toString())));
});

/* ---------- search / category / combined ---------- */

test('search matches title, description and category name', () => {
  const list = catalogue();
  assert.equal(applyFilters(list, { q: 'فايف' }).length, 0);
  assert.equal(applyFilters(list, { q: 'FiveM' }).length, 1);
  assert.equal(applyFilters(list, { q: 'وصف قصير' }).length, list.length);
  // 2 title matches + 1 that matches only via its category name (خدمة موقوفة)
  assert.equal(applyFilters(list, { q: 'ديسكورد' }).length, 3, 'category name matches too');
});

test('category filter + combined filters', () => {
  const list = catalogue();
  assert.equal(applyFilters(list, { category: 'discord' }).length, 3);
  const combined = applyFilters(list, { category: 'discord', deals: true });
  assert.equal(combined.length, 1);
  assert.equal(combined[0].title, 'نيترو ديسكورد');
});

/* ---------- price range ---------- */

test('min/max price filter uses the public effective price', () => {
  const list = catalogue();
  const inRange = applyFilters(list, { minPrice: 10, maxPrice: 60 });
  assert.deepEqual(
    inRange.map((s) => s.title).sort(),
    ['بوت ديسكورد احترافي', 'خدمة موقوفة', 'سكربت FiveM'].sort()
  );
  assert.equal(applyFilters(list, { minPrice: 100 })[0].title, 'موقع متجر');
  assert.equal(applyFilters(list, { maxPrice: 8 })[0].title, 'نيترو ديسكورد');
});

test('inverted min/max is normalized, never an error', () => {
  const list = catalogue();
  assert.deepEqual(
    applyFilters(list, { minPrice: 60, maxPrice: 10 }).map((s) => s._id),
    applyFilters(list, { minPrice: 10, maxPrice: 60 }).map((s) => s._id)
  );
});

test('quote-only services: visible without price filter, excluded (and counted) with one', () => {
  const list = catalogue();
  assert.ok(applyFilters(list, {}).some((s) => s.priceType === 'quote'));
  const priced = applyFilters(list, { minPrice: 1 });
  assert.ok(!priced.some((s) => s.priceType === 'quote'));
  assert.equal(quoteExcludedCount(list, { minPrice: 1 }), 1);
  assert.equal(quoteExcludedCount(list, {}), 0, 'no hint when no price filter');
});

/* ---------- pricing type / toggles ---------- */

test('pricing-type filter matches each of the three types', () => {
  const list = catalogue();
  assert.equal(applyFilters(list, { pricingType: 'quote' }).length, 1);
  assert.equal(applyFilters(list, { pricingType: 'starts_from' }).length, 1);
  assert.equal(applyFilters(list, { pricingType: 'fixed' }).length, 4);
});

test('deals/featured/availableOnly toggles', () => {
  const list = catalogue();
  assert.equal(applyFilters(list, { deals: true }).length, 1);
  assert.equal(applyFilters(list, { featured: true }).length, 1);
  assert.equal(applyFilters(list, { availableOnly: true }).length, list.length - 1);
});

/* ---------- sorting ---------- */

test('sorting: newest, price asc/desc (quote last), discount, recommended keeps admin order', () => {
  const list = catalogue();
  const newest = sortServices(list, 'newest');
  assert.equal(newest[0].title, 'خدمة موقوفة');
  const asc = sortServices(list, 'price_asc');
  assert.equal(asc[0].displayFinalPrice, 8);
  assert.equal(asc[asc.length - 1].priceType, 'quote', 'no-price services sort last');
  const desc = sortServices(list, 'price_desc');
  assert.equal(desc[0].displayFinalPrice, 120);
  assert.equal(desc[desc.length - 1].priceType, 'quote');
  const byDiscount = sortServices(list, 'discount');
  assert.equal(byDiscount[0].discountInfo?.percent, 25);
  assert.deepEqual(
    sortServices(list, 'recommended').map((s) => s._id),
    list.map((s) => s._id)
  );
});

/* ---------- purity / misc ---------- */

test('applyFilters and sortServices never mutate the input', () => {
  const list = deepFreeze(catalogue());
  const snapshot = JSON.stringify(list);
  applyFilters(list, { q: 'بوت', minPrice: 1, maxPrice: 99, deals: true });
  sortServices(list, 'price_desc');
  sortServices(list, 'newest');
  assert.equal(JSON.stringify(list), snapshot);
});

test('reset state: DEFAULT_FILTERS has nothing active', () => {
  assert.equal(hasActiveFilters(DEFAULT_FILTERS), false);
  assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, q: 'x' }), true);
  assert.equal(hasActiveFilters({ ...DEFAULT_FILTERS, minPrice: 0 }), true);
});

test('countByCategory counts by slug', () => {
  const counts = countByCategory(catalogue());
  assert.equal(counts.discord, 3);
  assert.equal(counts.web, 1);
});

/* ---------- sections (the homepage's big groups) ---------- */

test('groupCategoriesBySection nests categories under their section, admin order kept', () => {
  const cats = [
    { _id: '1', slug: 'discord', name: 'DISCORD', group: 'قسم الديسكورد' },
    { _id: '2', slug: 'accounts', name: 'ACCOUNTS', group: 'قسم الألعاب' },
    { _id: '3', slug: 'loose', name: 'بدون قسم', group: '' },
    { _id: '4', slug: 'fivem', name: 'FIVEM', group: 'قسم الألعاب' },
  ];
  const out = groupCategoriesBySection(cats);
  assert.deepEqual(
    out.map((s) => [s.section, s.categories.map((c) => c.slug)]),
    [
      ['قسم الديسكورد', ['discord']],
      ['قسم الألعاب', ['accounts', 'fivem']],
      ['', ['loose']],
    ],
    'sections keep admin order; sectionless categories come last'
  );
  assert.deepEqual(groupCategoriesBySection(null), []);
});

test('section filter matches every category inside it', () => {
  const list = catalogue();
  const gamingSlugs = ['discord', 'web']; // pretend both sit in one section
  const out = applyFilters(list, { section: 'قسم الألعاب' }, { sectionSlugs: gamingSlugs });
  assert.equal(out.length, 4, 'all services of both categories');
  assert.ok(out.every((s) => gamingSlugs.includes(s.category.slug)));
});

test('an unknown section matches nothing instead of everything', () => {
  const list = catalogue();
  assert.equal(applyFilters(list, { section: 'قسم غير موجود' }).length, 0);
});

test('section combines with the other filters', () => {
  const list = catalogue();
  const out = applyFilters(
    list,
    { section: 'قسم الديسكورد', deals: true },
    { sectionSlugs: ['discord'] }
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'نيترو ديسكورد');
});

test('section is part of the URL state and counts as an active filter', () => {
  const f = parseFilters(new URLSearchParams('section=%D9%82%D8%B3%D9%85%20%D8%A7%D9%84%D8%A3%D9%84%D8%B9%D8%A7%D8%A8'));
  assert.equal(f.section, 'قسم الألعاب');
  assert.equal(hasActiveFilters(f), true);
  assert.equal(hasActiveFilters(parseFilters(null)), false);
});
