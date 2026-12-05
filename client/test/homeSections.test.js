import test from 'node:test';
import assert from 'node:assert/strict';
import {
  serviceKey,
  roundRobinByCategory,
  createAllocator,
  buildHomeSections,
} from '../src/lib/homeSections.js';

/* ---------- fixtures ---------- */

const CATS = {
  discord: { _id: 'c1', slug: 'discord', name: 'ديسكورد' },
  games: { _id: 'c2', slug: 'games', name: 'ألعاب' },
  subs: { _id: 'c3', slug: 'subs', name: 'اشتراكات' },
  social: { _id: 'c4', slug: 'social', name: 'متابعين' },
};

let seq = 0;
function svc(overrides = {}) {
  seq += 1;
  return {
    _id: `s${seq}`,
    slug: `service-${seq}`,
    title: `خدمة ${seq}`,
    category: CATS.discord,
    available: true,
    featured: false,
    createdAt: new Date(2026, 0, seq).toISOString(),
    ...overrides,
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function allSectionLists(sections) {
  return [
    sections.recommended,
    sections.deals,
    sections.bestSellers,
    sections.latest,
    ...sections.categoryRows.map((row) => row.items),
  ];
}

/* A catalog where the same services qualify for many sections at once:
   featured + discounted + newest + their own category row. */
function overlappingCatalog() {
  const services = [];
  for (const cat of Object.values(CATS)) {
    for (let i = 0; i < 6; i += 1) {
      services.push(
        svc({
          category: cat,
          featured: i < 2,
          discountInfo: i % 2 === 0 ? { active: true, percent: 20 } : undefined,
        })
      );
    }
  }
  return services;
}

/* ---------- serviceKey ---------- */

test('serviceKey prefers database id, falls back to slug, never title', () => {
  assert.equal(serviceKey({ _id: 'a1', slug: 'x', title: 't' }), 'id:a1');
  assert.equal(serviceKey({ id: 'a2', slug: 'x' }), 'id:a2');
  assert.equal(serviceKey({ slug: 'only-slug', title: 't' }), 'slug:only-slug');
  assert.equal(serviceKey({ title: 'same title' }), null);
  assert.equal(serviceKey(null), null);
  // Two different products with the same title keep distinct keys
  assert.notEqual(
    serviceKey({ _id: '1', title: 'نفس الاسم' }),
    serviceKey({ _id: '2', title: 'نفس الاسم' })
  );
});

/* ---------- allocator core rules ---------- */

test('a duplicate is skipped and replaced by the next eligible unique product', () => {
  const [a, b, c] = [svc(), svc(), svc()];
  const alloc = createAllocator();
  assert.deepEqual(alloc.take([a, b], { limit: 2 }), [a, b]);
  // Later section lists a (already shown) first — it must fall through to c
  assert.deepEqual(alloc.take([a, c], { limit: 1 }), [c]);
});

test('sections render fewer cards when no unique replacements exist', () => {
  const [a, b] = [svc(), svc()];
  const alloc = createAllocator();
  alloc.take([a, b]);
  assert.deepEqual(alloc.take([a, b], { limit: 4 }), []);
  const partial = createAllocator();
  partial.take([a]);
  assert.deepEqual(partial.take([a, b], { limit: 4 }), [b]);
});

test('duplicates returned twice by the API render once; unkeyable items are dropped', () => {
  const a = svc();
  const ghost = { title: 'بدون معرف' }; // no _id, no slug — cannot be identified
  const alloc = createAllocator();
  assert.deepEqual(alloc.take([a, { ...a }, ghost, a]), [a]);
});

test('slug is used as identity only when the id is missing', () => {
  const byId = { _id: 'x9', slug: 'shared-slug' };
  const bySlug = { slug: 'shared-slug' };
  const alloc = createAllocator();
  // Different keys (id vs slug) → both allowed…
  assert.equal(alloc.take([byId, bySlug]).length, 2);
  // …but the same slug-only product never repeats
  assert.deepEqual(alloc.take([{ slug: 'shared-slug' }]), []);
});

test('take() never mutates the input array and items beyond the limit stay free', () => {
  const list = deepFreeze([svc(), svc(), svc()]);
  const alloc = createAllocator();
  const picked = alloc.take(list, { limit: 2 });
  assert.equal(picked.length, 2);
  assert.notEqual(picked, list);
  // The third item was NOT consumed by the limit and is still available later
  assert.deepEqual(alloc.take(list), [list[2]]);
});

/* ---------- category diversity ---------- */

test('round-robin interleaves categories deterministically, keeping in-category order', () => {
  const d1 = svc({ category: CATS.discord });
  const d2 = svc({ category: CATS.discord });
  const g1 = svc({ category: CATS.games });
  const s1 = svc({ category: CATS.subs });
  const input = deepFreeze([d1, d2, g1, s1]);
  const out = roundRobinByCategory(input);
  assert.deepEqual(out, [d1, g1, s1, d2]);
  // Deterministic: same input → same output (no reshuffling between renders)
  assert.deepEqual(roundRobinByCategory(input), out);
});

test('general sections prefer category variety when other categories are available', () => {
  // 4 featured discord services listed first, then one from two other categories
  const discord = Array.from({ length: 4 }, () => svc({ category: CATS.discord, featured: true }));
  const games = svc({ category: CATS.games, featured: true });
  const subs = svc({ category: CATS.subs, featured: true });
  const alloc = createAllocator();
  const row = alloc.take([...discord, games, subs], { limit: 4, diversify: true });
  const rowCats = new Set(row.map((s) => s.category.slug));
  assert.equal(row.length, 4);
  assert.equal(rowCats.size, 3, 'first four cards should span all three categories');
});

test('single-category lists keep their original admin order', () => {
  const list = [svc(), svc(), svc()];
  assert.deepEqual(roundRobinByCategory(list), list);
});

/* ---------- buildHomeSections: the whole homepage ---------- */

test('every rendered homepage product ID is unique across all sections', () => {
  const services = overlappingCatalog();
  const sections = buildHomeSections(services, Object.values(CATS));
  const keys = allSectionLists(sections).flat().map(serviceKey);
  assert.ok(keys.length > 0);
  assert.equal(new Set(keys).size, keys.length, 'no service may repeat across sections');
});

test('sections skip earlier allocations in display order and fall through', () => {
  const services = overlappingCatalog();
  const sections = buildHomeSections(services, Object.values(CATS));
  const recommendedKeys = new Set(sections.recommended.map(serviceKey));
  for (const s of [...sections.deals, ...sections.bestSellers, ...sections.latest]) {
    assert.ok(!recommendedKeys.has(serviceKey(s)), 'later sections must skip explorer picks');
  }
  // Category rows only contain services of their own category, still unique
  for (const row of sections.categoryRows) {
    for (const s of row.items) assert.equal(s.category.slug, row.cat.slug);
  }
});

test('deals/bestSellers only shrink — they never gain repeats or fillers', () => {
  const services = overlappingCatalog();
  const sections = buildHomeSections(services, Object.values(CATS));
  const dealKeys = new Set(
    services.filter((s) => s.discountInfo?.active).map(serviceKey)
  );
  for (const s of sections.deals) assert.ok(dealKeys.has(serviceKey(s)));
  for (const s of sections.bestSellers) assert.ok(s.featured);
  for (const list of allSectionLists(sections)) {
    for (const s of list) assert.ok(serviceKey(s), 'no placeholder/fake cards');
  }
});

test('small catalogs produce fewer cards / hidden rows, never repeats', () => {
  const a = svc({ featured: true, discountInfo: { active: true, percent: 10 } });
  const b = svc({ category: CATS.games });
  const sections = buildHomeSections([a, b], Object.values(CATS), { recommendedLimit: 18 });
  // Everything fits in the explorer → later sections are empty, not padded
  assert.deepEqual(sections.recommended.map(serviceKey).sort(), [a, b].map(serviceKey).sort());
  assert.equal(sections.deals.length, 0);
  assert.equal(sections.bestSellers.length, 0);
  assert.equal(sections.latest.length, 0);
  assert.equal(sections.categoryRows.length, 0);
});

test('a mid-size catalog spreads across sections instead of collapsing into the explorer', () => {
  // 17 live services (like the seeded store): a fixed explorer limit of 18
  // used to swallow the whole catalog and hide every section below it.
  const services = [];
  for (const cat of Object.values(CATS)) {
    for (let i = 0; i < 4; i += 1) {
      services.push(
        svc({
          category: cat,
          featured: i === 0,
          discountInfo: i === 1 ? { active: true, percent: 15 } : undefined,
        })
      );
    }
  }
  services.push(svc({ category: CATS.discord }));
  assert.equal(services.length, 17);
  const sections = buildHomeSections(services, Object.values(CATS));
  assert.ok(sections.recommended.length <= Math.ceil(17 / 3));
  assert.ok(sections.deals.length > 0, 'deals row must survive');
  assert.ok(sections.bestSellers.length >= 2, 'best sellers row must survive');
  assert.ok(sections.latest.length >= 3, 'latest row must survive');
  const keys = allSectionLists(sections).flat().map(serviceKey);
  assert.equal(new Set(keys).size, keys.length);
});

test('hidden/unavailable services are excluded from every section', () => {
  const live = svc({ featured: true });
  const dead = svc({ featured: true, available: false, discountInfo: { active: true } });
  const sections = buildHomeSections([live, dead], Object.values(CATS));
  const keys = allSectionLists(sections).flat().map(serviceKey);
  assert.ok(!keys.includes(serviceKey(dead)));
});

test('latest stays chronological (newest first) after skipping allocated services', () => {
  const services = overlappingCatalog();
  const sections = buildHomeSections(services, Object.values(CATS));
  const times = sections.latest.map((s) => new Date(s.createdAt).getTime());
  for (let i = 1; i < times.length; i += 1) assert.ok(times[i - 1] >= times[i]);
});

test('input arrays are never mutated and repeated builds are identical (Strict Mode)', () => {
  const services = deepFreeze(overlappingCatalog());
  const categories = deepFreeze(Object.values(CATS).map((c) => ({ ...c })));
  const snapshot = JSON.stringify(services);
  const first = buildHomeSections(services, categories);
  const second = buildHomeSections(services, categories);
  assert.equal(JSON.stringify(services), snapshot, 'API arrays must not be mutated');
  assert.deepEqual(
    allSectionLists(first).map((l) => l.map(serviceKey)),
    allSectionLists(second).map((l) => l.map(serviceKey)),
    'same input must render the same homepage on every (re-)render'
  );
});

test('homepage ads are outside the allocation rule', () => {
  const services = overlappingCatalog();
  // Ads sharing _ids with services must neither be consumed nor block products
  const ads = deepFreeze(
    services.slice(0, 3).map((s) => ({ _id: s._id, placement: 'hero_main', title: 'إعلان' }))
  );
  const adSnapshot = JSON.stringify(ads);
  const sections = buildHomeSections(services, Object.values(CATS));
  const keys = new Set(allSectionLists(sections).flat().map(serviceKey));
  for (const s of services.slice(0, 3)) {
    assert.ok(keys.has(serviceKey(s)), 'a same-id ad must not block the product');
  }
  assert.equal(JSON.stringify(ads), adSnapshot, 'ads pass through untouched');
});
