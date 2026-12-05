import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHomeCatalog, activeDeals, featuredServices } from '../src/lib/homeCatalog.js';
import { serviceKey } from '../src/lib/homeSections.js';

const CATS = [
  { _id: 'c1', slug: 'discord-bots', name: 'بوتات ديسكورد', icon: '🤖', group: 'قسم الديسكورد' },
  { _id: 'c2', slug: 'discord-nitro', name: 'نيترو', icon: '⚡', group: 'قسم الديسكورد' },
  { _id: 'c3', slug: 'games', name: 'ألعاب', icon: '🎮', group: 'قسم الألعاب' },
  { _id: 'c4', slug: 'web', name: 'مواقع ويب', icon: '🌐', group: '' },
  { _id: 'c5', slug: 'empty-cat', name: 'فارغ', icon: '📦', group: 'قسم الألعاب' },
];

let seq = 0;
function svc(slug, overrides = {}) {
  seq += 1;
  return {
    _id: `s${seq}`,
    title: `خدمة ${seq}`,
    category: { slug },
    available: true,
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

const catalogueServices = () => [
  svc('discord-bots'),
  svc('discord-bots', { discountInfo: { active: true, percent: 10 } }),
  svc('discord-nitro'),
  svc('games'),
  svc('games', { available: false }), // hidden service
  svc('web'),
];

test('categories sharing a group render under one section, admin order kept', () => {
  const sections = buildHomeCatalog(CATS, catalogueServices());
  assert.deepEqual(
    sections.map((s) => s.title),
    ['قسم الديسكورد', 'قسم الألعاب', '']
  );
  assert.deepEqual(
    sections[0].categories.map((c) => c.cat.slug),
    ['discord-bots', 'discord-nitro']
  );
  // Ungrouped category stands alone with no banner title
  assert.equal(sections[2].categories[0].cat.slug, 'web');
});

test('every available service appears exactly once across the whole catalog', () => {
  const services = catalogueServices();
  const sections = buildHomeCatalog(CATS, services);
  const keys = sections
    .flatMap((s) => s.categories)
    .flatMap((c) => c.items)
    .map(serviceKey);
  assert.equal(new Set(keys).size, keys.length, 'no repeats');
  // all available services present, the unavailable one absent
  assert.equal(keys.length, services.filter((s) => s.available !== false).length);
});

test('unavailable services, empty categories and API duplicates are dropped', () => {
  const dup = svc('games');
  const sections = buildHomeCatalog(CATS, [...catalogueServices(), dup, { ...dup }]);
  // empty-cat has no services → no empty carousel anywhere
  const slugs = sections.flatMap((s) => s.categories).map((c) => c.cat.slug);
  assert.ok(!slugs.includes('empty-cat'));
  // duplicate API rows render once
  const gameItems = sections
    .flatMap((s) => s.categories)
    .find((c) => c.cat.slug === 'games').items;
  assert.equal(new Set(gameItems.map(serviceKey)).size, gameItems.length);
});

test('inputs are never mutated and output is deterministic', () => {
  const cats = deepFreeze(JSON.parse(JSON.stringify(CATS)));
  const services = deepFreeze(catalogueServices());
  const snap = JSON.stringify([cats, services]);
  const a = buildHomeCatalog(cats, services);
  const b = buildHomeCatalog(cats, services);
  assert.equal(JSON.stringify([cats, services]), snap);
  assert.deepEqual(
    a.map((s) => s.categories.map((c) => c.items.map(serviceKey))),
    b.map((s) => s.categories.map((c) => c.items.map(serviceKey)))
  );
});

test('activeDeals: only live discounts on available services, deduplicated', () => {
  const services = catalogueServices();
  const deals = activeDeals([...services, services[1]]);
  assert.equal(deals.length, 1);
  assert.equal(deals[0].discountInfo.percent, 10);
  assert.deepEqual(activeDeals([]), []);
});

// The featured row is the homepage's TOP spotlight; deals moved to the bottom.
test('featuredServices: only featured AND available services', () => {
  const list = [
    svc('discord-bots', { featured: true }),
    svc('games', { featured: false }),
    svc('web'), // featured absent entirely
    svc('games', { featured: true, available: false }), // hidden -> excluded
  ];
  const featured = featuredServices(list);
  assert.equal(featured.length, 1);
  assert.equal(featured[0].featured, true);
  assert.equal(featured[0].available, true);
});

test('featuredServices: deduplicates by identity', () => {
  const one = svc('discord-bots', { featured: true });
  assert.equal(featuredServices([one, one, { ...one }]).length, 1);
});

test('featuredServices: preserves the incoming admin order', () => {
  const a = svc('discord-bots', { featured: true });
  const b = svc('games', { featured: true });
  const c = svc('web', { featured: true });
  assert.deepEqual(
    featuredServices([c, a, b]).map((s) => s._id),
    [c._id, a._id, b._id]
  );
});

test('featuredServices: tolerates empty and junk input', () => {
  assert.deepEqual(featuredServices([]), []);
  assert.deepEqual(featuredServices(null), []);
  assert.deepEqual(featuredServices([null, undefined, {}]), []);
});

test('featuredServices does not mutate its input', () => {
  const list = [svc('discord-bots', { featured: true }), svc('games')];
  const snapshot = JSON.stringify(list);
  featuredServices(list);
  assert.equal(JSON.stringify(list), snapshot);
});

// A service can legitimately be in BOTH spotlight rows — top and bottom.
test('a featured AND discounted service appears in both rows', () => {
  const both = svc('discord-bots', {
    featured: true,
    discountInfo: { active: true, percent: 25 },
  });
  assert.equal(featuredServices([both]).length, 1);
  assert.equal(activeDeals([both]).length, 1);
});
