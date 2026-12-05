// Final-audit guards: the dynamic price-filter heading (all five presentment
// currencies), coupon-preview localization, and the TopTicker home-path rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import { currencySymbol } from '../src/utils/money.js';
import { couponMessageText } from '../src/lib/cartBlockers.js';

const load = (locale, ns) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/${ns}.json`, import.meta.url)), 'utf8')
  );

const i18n = i18next.createInstance();
await i18n.init({
  lng: 'ar',
  fallbackLng: 'ar',
  resources: {
    ar: { services: load('ar', 'services'), errors: load('ar', 'errors') },
    en: { services: load('en', 'services'), errors: load('en', 'errors') },
  },
  interpolation: { escapeValue: false },
});
const t = (key, params) => i18n.t(key, params);
const ARABIC = /[؀-ۿ]/;

// ---------- price-filter heading, five currencies ----------

const SYMBOLS = { usd: '$', eur: '€', ils: '₪', aed: 'د.إ', sar: 'ر.س' };

test('the price-filter heading names the selected currency in Arabic', async () => {
  await i18n.changeLanguage('ar');
  for (const [code, symbol] of Object.entries(SYMBOLS)) {
    assert.equal(
      t('services:filters.priceTitle', { symbol: currencySymbol(code) }),
      `نطاق السعر (${symbol})`
    );
  }
});

test('the price-filter heading names the selected currency in English', async () => {
  await i18n.changeLanguage('en');
  for (const [code, symbol] of Object.entries(SYMBOLS)) {
    const text = t('services:filters.priceTitle', { symbol: currencySymbol(code) });
    assert.equal(text, `Price Range (${symbol})`);
    // The only permitted Arabic characters are the AED/SAR currency symbols
    const withoutSymbol = text.replace(symbol, '');
    assert.equal(ARABIC.test(withoutSymbol), false, text);
  }
});

// ---------- coupon preview localization ----------

test('known coupon verdicts render the active language with params', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    couponMessageText({ code: 'SAVE10', valid: false, message: 'عربي', errorCode: 'coupon_expired' }, t),
    'This coupon has expired'
  );
  assert.equal(
    couponMessageText(
      { code: 'SAVE10', valid: false, message: 'عربي', errorCode: 'coupon_min_order', errorParams: { min: 20 } },
      t
    ),
    'This coupon requires a minimum order value of $20'
  );
  assert.equal(
    couponMessageText({ code: 'SAVE10', valid: true, message: 'عربي', errorCode: 'coupon_service_discount_better' }, t),
    "The service's current offer is better than this coupon — the best price is applied for you automatically"
  );
  await i18n.changeLanguage('ar');
  assert.equal(
    couponMessageText({ code: 'SAVE10', valid: false, message: 'x', errorCode: 'coupon_invalid' }, t),
    'كود الخصم غير صحيح'
  );
});

test('coupon fallback chain: old message-only → unknown code → generic; valid+empty renders nothing', async () => {
  await i18n.changeLanguage('en');
  assert.equal(couponMessageText({ code: 'X', valid: false, message: 'رسالة قديمة' }, t), 'رسالة قديمة');
  assert.equal(
    couponMessageText({ code: 'X', valid: false, message: 'عربي', errorCode: 'coupon_future_thing' }, t),
    'عربي'
  );
  assert.equal(
    couponMessageText({ code: 'X', valid: false, message: '' }, t),
    "Couldn't apply the coupon — check the code and try again"
  );
  assert.equal(couponMessageText({ code: 'X', valid: true, message: '' }, t), '');
  assert.equal(couponMessageText(null, t), '');
  // malformed params never leak junk
  const text = couponMessageText(
    { valid: false, message: 'x', errorCode: 'coupon_min_order', errorParams: { min: { evil: 1 } } },
    t
  );
  assert.equal(text.includes('{{'), false);
  assert.equal(text.includes('[object Object]'), false);
});

// ---------- TopTicker home-path rule (source-level guard) ----------

test('Layout renders TopTicker exactly on /, /en and /en/ — nothing else', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/components/Layout.jsx', import.meta.url)),
    'utf8'
  );
  assert.match(source, /\[\s*'\/',\s*'\/en',\s*'\/en\/'\s*\]\.includes\(pathname\)\s*&&\s*<TopTicker/);
  // exactly one render site — no duplicate ticker
  assert.equal(source.match(/<TopTicker/g).length, 1);
});
