// Storefront price-label composition (src/lib/priceLabel.js): structured
// displayPriceKind → localized label, legacy displayPrice only as fallback.
// Uses the REAL common.json catalogs through a fresh i18next instance so the
// asserted strings are exactly what the storefront renders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import { priceTagLabel } from '../src/lib/priceLabel.js';

const load = (locale) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/common.json`, import.meta.url)), 'utf8')
  );

const i18n = i18next.createInstance();
await i18n.init({
  lng: 'ar',
  fallbackLng: 'ar',
  resources: { ar: { common: load('ar') }, en: { common: load('en') } },
  interpolation: { escapeValue: false },
});
const t = (key, params) => i18n.t(`common:${key}`, params);
const ARABIC = /[؀-ۿ]/;

const FIXED = {
  displayPriceKind: 'fixed',
  displayFinalPrice: 25,
  currency: 'usd',
  displayPrice: '$25',
};
const STARTS = {
  displayPriceKind: 'starts_from',
  displayFinalPrice: 15,
  currency: 'usd',
  displayPrice: 'يبدأ من $15',
};
const QUOTE = {
  displayPriceKind: 'quote',
  displayFinalPrice: null,
  currency: 'usd',
  displayPrice: 'حسب الطلب',
};

test('Arabic fixed price: just the formatted amount', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(priceTagLabel(FIXED, t), '$25');
});

test('English fixed price: same formatted amount, no Arabic string involved', async () => {
  await i18n.changeLanguage('en');
  assert.equal(priceTagLabel(FIXED, t), '$25');
});

test('Arabic starts-from: the exact template the store has always shown', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(priceTagLabel(STARTS, t), 'يبدأ من $15');
});

test('English starts-from: localized template, not the Arabic displayPrice', async () => {
  await i18n.changeLanguage('en');
  assert.equal(priceTagLabel(STARTS, t), 'Starts from $15');
});

test('Arabic quote: the catalog label', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(priceTagLabel(QUOTE, t), 'حسب الطلب');
});

test('English quote: the catalog label', async () => {
  await i18n.changeLanguage('en');
  assert.equal(priceTagLabel(QUOTE, t), 'Custom quote');
});

test('a non-USD presentment currency formats with its own symbol', async () => {
  await i18n.changeLanguage('en');
  // formatMoney drops trailing zero fractions (minimumFractionDigits: 0) —
  // the same style every other money surface in the storefront uses
  const ils = { displayPriceKind: 'fixed', displayFinalPrice: 92.5, currency: 'ils' };
  assert.equal(priceTagLabel(ils, t), '₪92.5');
  const eur = { displayPriceKind: 'starts_from', displayFinalPrice: 13.99, currency: 'eur' };
  assert.equal(priceTagLabel(eur, t), 'Starts from €13.99');
});

test('old response without structured fields falls back to displayPrice, then price', async () => {
  await i18n.changeLanguage('en');
  assert.equal(priceTagLabel({ displayPrice: 'يبدأ من $9' }, t), 'يبدأ من $9');
  assert.equal(priceTagLabel({ price: 'نص قديم' }, t), 'نص قديم');
  assert.equal(priceTagLabel({}, t), 'Custom quote'); // nothing at all → safe label
});

test('an unknown displayPriceKind fails safely to the legacy fallback chain', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    priceTagLabel({ displayPriceKind: 'subscription', displayPrice: 'x', price: 'y' }, t),
    'x'
  );
  // a structured kind whose amount is missing degrades the same way
  assert.equal(
    priceTagLabel({ displayPriceKind: 'fixed', displayFinalPrice: null, displayPrice: 'z' }, t),
    'z'
  );
  // custom_text prefers the (server-localized) free-text price field
  assert.equal(
    priceTagLabel({ displayPriceKind: 'custom_text', price: 'Special deal', displayPrice: 'عربي' }, t),
    'Special deal'
  );
});

test('structured English output never contains Arabic characters', async () => {
  await i18n.changeLanguage('en');
  for (const service of [FIXED, STARTS, QUOTE, { displayPriceKind: 'fixed', displayFinalPrice: 3.7, currency: 'aed' }]) {
    const label = priceTagLabel(service, t);
    assert.equal(ARABIC.test(label), false, `Arabic leaked: ${label}`);
  }
});
