// Catalog tree tests (src/lib/catalogTree.js) — the section → category →
// product hierarchy behind the admin catalog browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_SECTION,
  buildCatalogTree,
  orphanServices,
  servicesInCategory,
  servicesInSection,
  sectionKeyOfCategory,
} from '../src/lib/catalogTree.js';

const CATEGORIES = [
  { _id: 'c1', name: 'بوتات', group: 'قسم الديسكورد', sortOrder: 0 },
  { _id: 'c2', name: 'تصاميم', group: 'قسم الديسكورد', sortOrder: 1 },
  { _id: 'c3', name: 'سيرفرات', group: 'قسم الألعاب', sortOrder: 2 },
  { _id: 'c4', name: 'متفرقات', group: '', sortOrder: 3 },
];

// Mixed shapes on purpose: the API populates `category`, some callers do not
const SERVICES = [
  { _id: 's1', title: 'بوت 1', category: { _id: 'c1', name: 'بوتات' } },
  { _id: 's2', title: 'بوت 2', category: 'c1' },
  { _id: 's3', title: 'تصميم', category: { _id: 'c2' } },
  { _id: 's4', title: 'سيرفر', category: 'c3' },
  { _id: 's5', title: 'يتيم', category: 'deleted-cat' },
  { _id: 's6', title: 'بلا تصنيف', category: null },
];

test('the tree groups categories under their section, sectionless last', () => {
  const tree = buildCatalogTree(CATEGORIES, SERVICES);
  assert.deepEqual(
    tree.map((s) => s.key),
    ['قسم الديسكورد', 'قسم الألعاب', NO_SECTION]
  );
  assert.deepEqual(tree[0].categories.map((c) => c._id), ['c1', 'c2']);
  assert.deepEqual(tree[2].categories.map((c) => c._id), ['c4']);
});

test('a section keeps its first category position, not alphabetical order', () => {
  const reordered = [CATEGORIES[2], CATEGORIES[0], CATEGORIES[1]];
  const tree = buildCatalogTree(reordered, SERVICES);
  assert.deepEqual(tree.map((s) => s.key), ['قسم الألعاب', 'قسم الديسكورد']);
});

test('product counts roll up from categories to their section', () => {
  const tree = buildCatalogTree(CATEGORIES, SERVICES);
  const discord = tree.find((s) => s.key === 'قسم الديسكورد');
  assert.equal(discord.categories.find((c) => c._id === 'c1').productCount, 2);
  assert.equal(discord.categories.find((c) => c._id === 'c2').productCount, 1);
  assert.equal(discord.productCount, 3);
  assert.equal(tree.find((s) => s.key === 'قسم الألعاب').productCount, 1);
  assert.equal(tree.find((s) => s.key === NO_SECTION).productCount, 0);
});

test('both populated and raw category references are counted', () => {
  // s1 uses an object, s2 a plain id — both belong to c1
  const tree = buildCatalogTree([CATEGORIES[0]], SERVICES);
  assert.equal(tree[0].categories[0].productCount, 2);
});

test('section names are matched on their trimmed value', () => {
  const tree = buildCatalogTree(
    [
      { _id: 'a', name: 'أ', group: 'قسم' },
      { _id: 'b', name: 'ب', group: '  قسم  ' },
    ],
    []
  );
  assert.equal(tree.length, 1);
  assert.equal(tree[0].categories.length, 2);
});

test('the tree never mutates the categories it is given', () => {
  const snapshot = JSON.stringify(CATEGORIES);
  buildCatalogTree(CATEGORIES, SERVICES);
  assert.equal(JSON.stringify(CATEGORIES), snapshot);
  // productCount is added to a COPY
  assert.equal('productCount' in CATEGORIES[0], false);
});

test('empty and junk input yields an empty tree rather than throwing', () => {
  assert.deepEqual(buildCatalogTree([], []), []);
  assert.deepEqual(buildCatalogTree(null, null), []);
  assert.deepEqual(buildCatalogTree([null, undefined], []), []);
});

test('products with a missing or deleted category are reported as orphans', () => {
  const orphans = orphanServices(CATEGORIES, SERVICES);
  assert.deepEqual(orphans.map((s) => s._id), ['s5', 's6']);
});

test('no orphans when every product has a live category', () => {
  assert.deepEqual(orphanServices(CATEGORIES, SERVICES.slice(0, 4)), []);
});

test('servicesInCategory filters by id across both reference shapes', () => {
  assert.deepEqual(servicesInCategory(SERVICES, 'c1').map((s) => s._id), ['s1', 's2']);
  assert.deepEqual(servicesInCategory(SERVICES, 'c3').map((s) => s._id), ['s4']);
  assert.deepEqual(servicesInCategory(SERVICES, ''), []);
  assert.deepEqual(servicesInCategory(SERVICES, 'nope'), []);
});

test('servicesInSection spans every category of the section', () => {
  const tree = buildCatalogTree(CATEGORIES, SERVICES);
  assert.deepEqual(
    servicesInSection(tree, SERVICES, 'قسم الديسكورد').map((s) => s._id),
    ['s1', 's2', 's3']
  );
  assert.deepEqual(servicesInSection(tree, SERVICES, NO_SECTION), []);
  assert.deepEqual(servicesInSection(tree, SERVICES, 'unknown'), []);
});

test('a category resolves back to its section key for breadcrumb restoration', () => {
  assert.equal(sectionKeyOfCategory(CATEGORIES, 'c1'), 'قسم الديسكورد');
  assert.equal(sectionKeyOfCategory(CATEGORIES, 'c3'), 'قسم الألعاب');
  assert.equal(sectionKeyOfCategory(CATEGORIES, 'c4'), NO_SECTION);
  assert.equal(sectionKeyOfCategory(CATEGORIES, 'missing'), '');
  assert.equal(sectionKeyOfCategory([], 'c1'), '');
});
