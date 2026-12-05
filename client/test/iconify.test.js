import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURED_COLLECTIONS,
  SEARCH_LIMIT,
  STARTER_ICONS,
  cacheKey,
  collectionUrl,
  collectionsUrl,
  isIconifyName,
  parseCollectionResponse,
  parseCollections,
  parseSearchResponse,
  searchUrl,
  splitIconName,
} from '../src/lib/iconify.js';

/* ---------- telling an Iconify name from a legacy emoji ---------- */

test('isIconifyName accepts real Iconify names', () => {
  for (const name of [
    'lucide:bot',
    'mdi:discord',
    'material-symbols:storefront',
    'ph:paint-brush-broad-bold',
    'tabler:device-gamepad-2',
    'fa6-solid:crown',
  ]) {
    assert.equal(isIconifyName(name), true, name);
  }
});

test('isIconifyName rejects everything a category could hold instead', () => {
  for (const value of [
    '', // no icon
    '🤖', // the emoji every existing category has
    '🎮 ألعاب',
    'ديسكورد',
    'lucide', // prefix with no name
    ':bot', // name with no prefix
    'Lucide:Bot', // Iconify names are lowercase
    'lucide:bot:extra',
    'lucide bot',
    undefined,
    null,
    42,
  ]) {
    assert.equal(isIconifyName(value), false, String(value));
  }
});

test('isIconifyName ignores surrounding whitespace', () => {
  assert.equal(isIconifyName('  lucide:bot  '), true);
});

test('splitIconName splits a name and refuses an emoji', () => {
  assert.deepEqual(splitIconName('material-symbols:storefront'), {
    prefix: 'material-symbols',
    name: 'storefront',
  });
  assert.equal(splitIconName('🤖'), null);
  assert.equal(splitIconName(''), null);
});

/* ---------- request URLs ---------- */

test('searchUrl hits the documented endpoint with the 128 limit', () => {
  const url = new URL(searchUrl('bot'));
  assert.equal(url.origin + url.pathname, 'https://api.iconify.design/search');
  assert.equal(url.searchParams.get('query'), 'bot');
  assert.equal(url.searchParams.get('limit'), String(SEARCH_LIMIT));
  assert.equal(SEARCH_LIMIT, 128);
  assert.equal(url.searchParams.has('prefix'), false);
});

test('searchUrl adds ?prefix only when a collection is chosen', () => {
  const url = new URL(searchUrl('  bot  ', { prefix: 'lucide' }));
  assert.equal(url.searchParams.get('query'), 'bot');
  assert.equal(url.searchParams.get('prefix'), 'lucide');
});

test('searchUrl encodes queries that would otherwise break the URL', () => {
  const url = new URL(searchUrl('game & chat'));
  assert.equal(url.searchParams.get('query'), 'game & chat');
});

test('collections endpoints', () => {
  assert.equal(collectionsUrl(), 'https://api.iconify.design/collections');
  assert.equal(
    collectionUrl('material-symbols'),
    'https://api.iconify.design/collection?prefix=material-symbols'
  );
});

/* ---------- session cache keys ---------- */

test('cacheKey separates collections and ignores case/padding', () => {
  assert.equal(cacheKey('Bot', 'lucide'), cacheKey('  bot', 'lucide'));
  assert.notEqual(cacheKey('bot', 'lucide'), cacheKey('bot', 'mdi'));
  assert.notEqual(cacheKey('bot', ''), cacheKey('bot', 'mdi'));
});

/* ---------- API responses ---------- */

test('parseSearchResponse keeps valid names and survives a malformed body', () => {
  assert.deepEqual(parseSearchResponse({ icons: ['lucide:bot', 'mdi:home', 'broken'] }), [
    'lucide:bot',
    'mdi:home',
  ]);
  assert.deepEqual(parseSearchResponse({}), []);
  assert.deepEqual(parseSearchResponse(null), []);
  assert.deepEqual(parseSearchResponse({ icons: 'nope' }), []);
});

test('parseCollectionResponse prefixes, flattens categories and de-duplicates', () => {
  const names = parseCollectionResponse(
    {
      uncategorized: ['bot', 'home'],
      categories: { Media: ['play', 'home'], Arrows: ['arrow-up'] },
    },
    'lucide'
  );
  assert.deepEqual(names, ['lucide:bot', 'lucide:home', 'lucide:play', 'lucide:arrow-up']);
});

test('parseCollectionResponse caps a huge set so the grid stays usable', () => {
  const uncategorized = Array.from({ length: 500 }, (_, i) => `icon-${i}`);
  assert.equal(parseCollectionResponse({ uncategorized }, 'mdi').length, 200);
  assert.equal(parseCollectionResponse({ uncategorized }, 'mdi', 12).length, 12);
});

test('parseCollectionResponse needs both a body and a prefix', () => {
  assert.deepEqual(parseCollectionResponse(null, 'mdi'), []);
  assert.deepEqual(parseCollectionResponse({ uncategorized: ['bot'] }, ''), []);
  assert.deepEqual(parseCollectionResponse({}, 'mdi'), []);
});

test('parseCollections lists the featured sets first, then the rest by title', () => {
  const list = parseCollections({
    zzz: { name: 'Zulu Icons', total: 10 },
    mdi: { name: 'Material Design Icons', total: 7447 },
    aaa: { name: 'Alpha Icons', total: 5 },
    lucide: { name: 'Lucide', total: 1400 },
  });
  assert.deepEqual(
    list.map((c) => c.prefix),
    ['lucide', 'mdi', 'aaa', 'zzz']
  );
  assert.deepEqual(list[1], { prefix: 'mdi', title: 'Material Design Icons', total: 7447 });
});

test('parseCollections falls back to the prefix when a set has no name', () => {
  const [only] = parseCollections({ solar: {} });
  assert.deepEqual(only, { prefix: 'solar', title: 'solar', total: 0 });
  assert.deepEqual(parseCollections(null), []);
});

/* ---------- the no-search default shelf ---------- */

test('every starter icon is a valid, unique Iconify name', () => {
  assert.ok(STARTER_ICONS.length >= 40);
  assert.equal(new Set(STARTER_ICONS).size, STARTER_ICONS.length);
  for (const name of STARTER_ICONS) assert.equal(isIconifyName(name), true, name);
});

test('the starter shelf draws on the featured collections', () => {
  const prefixes = new Set(STARTER_ICONS.map((n) => splitIconName(n).prefix));
  for (const prefix of prefixes) {
    assert.ok(FEATURED_COLLECTIONS.includes(prefix), `unexpected collection: ${prefix}`);
  }
});
