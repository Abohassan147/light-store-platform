// Cart-blocker text resolution (src/lib/cartBlockers.js) against the REAL
// errors catalogs: known code → active language, unknown → Arabic message,
// nothing → localized generic. No placeholders/keys/junk can ever render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import { cartBlockerText, removedReasonText, cartLineIssueText } from '../src/lib/cartBlockers.js';

const load = (locale) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/errors.json`, import.meta.url)), 'utf8')
  );

const i18n = i18next.createInstance();
await i18n.init({
  lng: 'ar',
  fallbackLng: 'ar',
  resources: { ar: { errors: load('ar') }, en: { errors: load('en') } },
  interpolation: { escapeValue: false },
});
const t = (key, params) => i18n.t(key, params);
const ARABIC = /[؀-ۿ]/;

// Exactly what the preview emits today
const QTY_BLOCKER = {
  type: 'quantity',
  code: 'quantity_out_of_range',
  message: 'الكمية المسموحة لخدمة «تصميم شعار» بين 1 و 5',
  params: { title: 'تصميم شعار', min: 1, max: 5 },
};
const STOCK_BLOCKER = {
  type: 'quantity',
  code: 'insufficient_stock',
  message: 'المتبقي من خدمة «تصميم شعار» 3 فقط — قلّل الكمية',
  params: { title: 'تصميم شعار', remaining: 3 },
};

test('Arabic quantity + stock blockers render the byte-identical server text', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(cartBlockerText(QTY_BLOCKER, t), QTY_BLOCKER.message);
  assert.equal(cartBlockerText(STOCK_BLOCKER, t), STOCK_BLOCKER.message);
});

test('English quantity + stock blockers render English templates', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    cartBlockerText(QTY_BLOCKER, t),
    'The allowed quantity for “تصميم شعار” is between 1 and 5'
  );
  assert.equal(
    cartBlockerText(STOCK_BLOCKER, t),
    'Only 3 left of “تصميم شعار” — reduce the quantity'
  );
});

test('cart-total blocker interpolates its maximum in both languages', async () => {
  const b = { type: 'cart_total', code: 'cart_total_units_exceeded', message: 'x', params: { max: 50 } };
  await i18n.changeLanguage('ar');
  assert.equal(cartBlockerText(b, t), 'إجمالي القطع في السلة لا يمكن أن يتجاوز 50');
  await i18n.changeLanguage('en');
  assert.equal(cartBlockerText(b, t), "The total number of units in the cart can't exceed 50");
});

test('removed entries: unavailable / not payable / gone resolve through reason fallback chain', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    removedReasonText({ code: 'cart_removed_unavailable', params: { title: 'Logo' }, reason: 'عربي' }, t),
    '“Logo” is currently unavailable'
  );
  assert.equal(
    removedReasonText({ code: 'cart_removed_not_payable', params: { title: 'Logo' }, reason: 'عربي' }, t),
    '“Logo” is ordered separately (custom pricing)'
  );
  assert.equal(removedReasonText({ code: 'cart_service_gone', reason: 'عربي' }, t), 'This service no longer exists');
  // old cached entry without a code → its Arabic reason survives
  assert.equal(removedReasonText({ reason: 'سبب قديم' }, t), 'سبب قديم');
});

test('per-line item issues resolve via issueCode; clean lines render nothing', async () => {
  await i18n.changeLanguage('en');
  const item = { issue: STOCK_BLOCKER.message, issueCode: 'insufficient_stock', issueParams: STOCK_BLOCKER.params };
  assert.equal(cartLineIssueText(item, t), 'Only 3 left of “تصميم شعار” — reduce the quantity');
  assert.equal(cartLineIssueText({ issue: '', issueCode: undefined }, t), '');
  // old response: string issue only → shown as-is
  assert.equal(cartLineIssueText({ issue: 'مشكلة قديمة' }, t), 'مشكلة قديمة');
});

test('old blocker with message only keeps working (cached/legacy responses)', async () => {
  await i18n.changeLanguage('en');
  assert.equal(cartBlockerText({ code: 'quantity', message: 'نص عربي قديم' }, t), 'نص عربي قديم');
  assert.equal(cartBlockerText({ message: 'رسالة فقط' }, t), 'رسالة فقط');
});

test('unknown code falls back to message, then to the localized generic', async () => {
  await i18n.changeLanguage('en');
  assert.equal(cartBlockerText({ code: 'future_thing', message: 'عربي' }, t), 'عربي');
  assert.equal(
    cartBlockerText({ code: 'future_thing' }, t),
    "Checkout isn't possible right now — review your cart and try again"
  );
  await i18n.changeLanguage('ar');
  assert.equal(cartBlockerText({}, t), 'لا يمكن إتمام الطلب حالياً — راجع سلتك وحاول مجدداً');
});

test('malformed params never leak placeholders, undefined, null or objects', async () => {
  await i18n.changeLanguage('en');
  for (const params of [undefined, null, 'junk', [1], { title: { x: 1 }, max: null }]) {
    const text = cartBlockerText({ code: 'quantity_out_of_range', message: 'x', params }, t);
    assert.equal(text.includes('{{'), false, JSON.stringify(params));
    assert.equal(text.includes('[object Object]'), false);
    assert.equal(text.includes('undefined'), false);
    assert.equal(/\bnull\b/.test(text), false);
  }
});

test('known English blocker output contains no Arabic characters (Latin params)', async () => {
  await i18n.changeLanguage('en');
  const blockers = [
    { code: 'cart_items_removed', message: 'x' },
    { code: 'cart_empty', message: 'x' },
    { code: 'cart_total_too_high', message: 'x' },
    { code: 'pending_orders', message: 'x', params: { count: 2, limit: 3 } },
    { code: 'quantity_out_of_range', message: 'x', params: { title: 'Logo', min: 1, max: 5 } },
    { code: 'out_of_stock', message: 'x', params: { title: 'Logo' } },
  ];
  for (const b of blockers) {
    const text = cartBlockerText(b, t);
    assert.ok(text.length > 0);
    assert.equal(ARABIC.test(text), false, `Arabic leaked: ${text}`);
    assert.equal(text.includes('errors:'), false, 'raw key leaked');
  }
});
