// System chat-message localization (src/lib/chatMessages.js), asserted
// against the REAL common.json catalogs through a fresh i18next instance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import { chatMessageText } from '../src/lib/chatMessages.js';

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

// Exactly what server/lib/chat.js stores today
const ORDER_MSG = {
  authorType: 'system',
  body: 'استلمنا طلبك LS-1042 — تصميم شعار بقيمة 92.5 ils.\nسيتواصل معك فريقنا هنا لتنسيق التفاصيل والتسليم. اكتب رسالتك في أي وقت.',
  systemCode: 'order_received',
  systemParams: { orderNumber: 'LS-1042', label: 'تصميم شعار', amount: 92.5, currency: 'ils' },
};
const PAID_MSG = {
  authorType: 'system',
  body: '✅ تم تأكيد الدفع للطلب LS-1042 عبر Stripe — سيبدأ فريقنا العمل على طلبك.',
  systemCode: 'payment_confirmed',
  systemParams: { orderNumber: 'LS-1042' },
};

test('Arabic order_received matches the stored Arabic body wording', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(chatMessageText(ORDER_MSG, t), ORDER_MSG.body);
  // quote flow (amount 0) → the no-amount template, also body-equivalent
  const quote = {
    ...ORDER_MSG,
    systemParams: { orderNumber: 'LS-9', label: 'خدمة', amount: 0, currency: 'usd' },
  };
  assert.equal(
    chatMessageText(quote, t),
    'استلمنا طلبك LS-9 — خدمة.\nسيتواصل معك فريقنا هنا لتنسيق التفاصيل والتسليم. اكتب رسالتك في أي وقت.'
  );
});

test('English order_received renders the English template with the same params', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    chatMessageText(ORDER_MSG, t),
    "We've received your order LS-1042 — تصميم شعار for 92.5 ils.\nOur team will follow up with you here to coordinate the details and delivery. Write a message any time."
  );
});

test('Arabic payment_confirmed matches the stored body', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(chatMessageText(PAID_MSG, t), PAID_MSG.body);
});

test('English payment_confirmed renders English', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    chatMessageText(PAID_MSG, t),
    '✅ Payment confirmed for order LS-1042 via Stripe — our team will start working on your order.'
  );
});

test('systemParams interpolate into the template (numbers become strings)', async () => {
  await i18n.changeLanguage('en');
  const text = chatMessageText(PAID_MSG, t);
  assert.ok(text.includes('LS-1042'));
  assert.equal(text.includes('{{'), false);
});

test('an ordinary message without systemCode keeps its body unchanged', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    chatMessageText({ authorType: 'customer', body: 'مرحباً، عندي سؤال' }, t),
    'مرحباً، عندي سؤال'
  );
  assert.equal(chatMessageText({ authorType: 'system', body: 'سطر قديم' }, t), 'سطر قديم');
});

test('an unknown systemCode falls back to the stored body', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    chatMessageText({ systemCode: 'future_code', body: 'نص عربي محفوظ' }, t),
    'نص عربي محفوظ'
  );
});

test('an unknown systemCode WITHOUT a body uses the localized generic fallback', async () => {
  await i18n.changeLanguage('en');
  assert.equal(chatMessageText({ systemCode: 'future_code', body: '' }, t), 'System message');
  await i18n.changeLanguage('ar');
  assert.equal(chatMessageText({ systemCode: 'future_code' }, t), 'رسالة من النظام');
});

test('missing or malformed systemParams never leak placeholders, undefined or objects', async () => {
  await i18n.changeLanguage('en');
  for (const params of [undefined, null, 'junk', [1, 2], { orderNumber: { hack: 1 }, label: null }]) {
    const text = chatMessageText({ systemCode: 'order_received', body: 'x', systemParams: params }, t);
    assert.equal(text.includes('{{'), false, `placeholders leaked for ${JSON.stringify(params)}`);
    assert.equal(text.includes('[object Object]'), false);
    assert.equal(text.includes('undefined'), false);
    assert.equal(text.includes('null'), false);
  }
});

test('HTML-like params stay plain text in the returned string (React renders text nodes)', async () => {
  await i18n.changeLanguage('en');
  const text = chatMessageText(
    { systemCode: 'payment_confirmed', body: '', systemParams: { orderNumber: '<b>LS-1</b><script>x</script>' } },
    t
  );
  // the markup survives as literal characters — never parsed into elements
  assert.ok(text.includes('<b>LS-1</b><script>x</script>'));
});

test('known English system messages contain no Arabic characters (Latin params)', async () => {
  await i18n.changeLanguage('en');
  const order = {
    systemCode: 'order_received',
    systemParams: { orderNumber: 'LS-7', label: 'Logo design', amount: 25, currency: 'usd' },
  };
  for (const msg of [order, PAID_MSG]) {
    assert.equal(ARABIC.test(chatMessageText(msg, t)), false);
  }
});

test('no raw translation keys ever reach the customer', async () => {
  for (const lng of ['ar', 'en']) {
    await i18n.changeLanguage(lng);
    for (const msg of [ORDER_MSG, PAID_MSG, { systemCode: 'nope', body: '' }]) {
      const text = chatMessageText(msg, t);
      assert.equal(text.includes('chat.system'), false, `raw key leaked (${lng}): ${text}`);
    }
  }
});
