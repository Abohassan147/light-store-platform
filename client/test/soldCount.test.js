// Sold-count localization (src/lib/soldCount.js): CLDR plural categories via
// i18next over the REAL common.json catalogs — never hand-picked forms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import { normalizeSoldCount, soldCountText } from '../src/lib/soldCount.js';

const load = (locale) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/common.json`, import.meta.url)), 'utf8')
  );

const arCatalog = load('ar');
const enCatalog = load('en');

const i18n = i18next.createInstance();
await i18n.init({
  lng: 'ar',
  fallbackLng: 'ar',
  resources: { ar: { common: arCatalog }, en: { common: enCatalog } },
  interpolation: { escapeValue: false },
});
const t = (key, params) => i18n.t(key, params);
const ARABIC = /[؀-ۿ]/;

test('Arabic: every CLDR category renders its historical wording', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(soldCountText(0, t), ''); // zero = hidden, the long-standing contract
  assert.equal(soldCountText(1, t), 'تم البيع مرة واحدة'); // one
  assert.equal(soldCountText(2, t), 'تم البيع مرتين'); // two
  assert.equal(soldCountText(7, t), 'تم البيع 7 مرة'); // few (3–10)
  assert.equal(soldCountText(28, t), 'تم البيع 28 مرة'); // many (11–99)
  assert.equal(soldCountText(4128, t), 'تم البيع 4128 مرة'); // other
});

test('English: natural singular/plural, zero hidden', async () => {
  await i18n.changeLanguage('en');
  assert.equal(soldCountText(0, t), '');
  assert.equal(soldCountText(1, t), 'Sold once');
  assert.equal(soldCountText(2, t), 'Sold 2 times');
  assert.equal(soldCountText(4128, t), 'Sold 4128 times');
});

test('numeric strings normalize like numbers (older cached payloads)', async () => {
  assert.equal(normalizeSoldCount('7'), 7);
  assert.equal(normalizeSoldCount('4128'), 4128);
  assert.equal(normalizeSoldCount('2.9'), 2); // truncated, never rounded up
  await i18n.changeLanguage('en');
  assert.equal(soldCountText('3', t), 'Sold 3 times');
});

test('invalid and negative values normalize to zero → nothing renders', async () => {
  for (const bad of [undefined, null, NaN, -3, '-5', 'junk', {}, [], Infinity]) {
    assert.equal(normalizeSoldCount(bad), 0, `normalize(${String(bad)})`);
  }
  await i18n.changeLanguage('en');
  assert.equal(soldCountText(undefined, t), '');
  assert.equal(soldCountText(-3, t), '');
  assert.equal(soldCountText(NaN, t), '');
});

test('English output contains no Arabic characters across representative counts', async () => {
  await i18n.changeLanguage('en');
  for (const n of [1, 2, 7, 28, 4128]) {
    const text = soldCountText(n, t);
    assert.ok(text.length > 0);
    assert.equal(ARABIC.test(text), false, `Arabic leaked: ${text}`);
  }
});

test('catalog parity: each language carries the plural forms ITS OWN CLDR rules need', () => {
  // Arabic distinguishes one/two/few/many/other for positive counts; English
  // needs one/other. (zero never renders — the '' contract precedes i18next.)
  for (const key of ['count_one', 'count_two', 'count_few', 'count_many', 'count_other']) {
    assert.equal(typeof arCatalog.sold[key], 'string', `ar sold.${key}`);
    assert.ok(arCatalog.sold[key].trim());
  }
  for (const key of ['count_one', 'count_other']) {
    assert.equal(typeof enCatalog.sold[key], 'string', `en sold.${key}`);
    assert.ok(enCatalog.sold[key].trim());
  }
});

test('soldCountLabel is gone: no export, no imports, no usages left', async () => {
  const reviews = await import('../src/lib/reviews.js');
  assert.equal(reviews.soldCountLabel, undefined);
  for (const rel of [
    '../src/components/SoldCounter.jsx',
    '../src/components/home/ServiceTile.jsx',
    '../src/lib/reviews.js',
  ]) {
    const source = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    assert.equal(
      /soldCountLabel\s*\(/.test(source),
      false,
      `${rel} still calls soldCountLabel`
    );
  }
});
