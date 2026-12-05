// Optional-English form logic for PoliciesManage / SettingsManage
// (src/lib/adminEnForms.js): merge, dirty detection, and the exact payload
// shapes PUT /api/admin/policies/:key and PUT /api/admin/settings consume.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  policyForm,
  policyDirty,
  policyPayload,
  settingsEnForm,
  settingsEnPayload,
  SETTINGS_EN_FIELDS,
} from '../src/lib/adminEnForms.js';

const POLICY = {
  key: 'terms',
  title: 'شروط الخدمة',
  content: 'النص العربي الكامل',
  version: 3,
  isActive: true,
};
const POLICY_EN = { ...POLICY, en: { title: 'Terms of Service', content: 'Full English text' } };

// ---------- Arabic-only payload ----------

test('Arabic-only policy: payload keeps the Arabic and sends an empty en object', () => {
  const payload = policyPayload(policyForm(POLICY, undefined));
  assert.deepEqual(payload, {
    title: 'شروط الخدمة',
    content: 'النص العربي الكامل',
    en: { title: '', content: '' },
  });
});

// ---------- bilingual payload ----------

test('bilingual policy: both languages ride in one payload, exact server shape', () => {
  const form = policyForm(POLICY_EN, undefined);
  const payload = policyPayload(form);
  assert.deepEqual(payload, {
    title: 'شروط الخدمة',
    content: 'النص العربي الكامل',
    en: { title: 'Terms of Service', content: 'Full English text' },
  });
  // no invented fields — the PUT accepts exactly these keys
  assert.deepEqual(Object.keys(payload).sort(), ['content', 'en', 'title']);
  assert.deepEqual(Object.keys(payload.en).sort(), ['content', 'title']);
});

// ---------- empty-English fallback payload ----------

test('clearing English sends empty strings — the fallback signal, never a deletion of Arabic', () => {
  const draft = { ...policyForm(POLICY_EN, undefined), en: { title: '  ', content: '' } };
  const payload = policyPayload(draft);
  assert.deepEqual(payload.en, { title: '', content: '' }); // trimmed like the server
  assert.equal(payload.title, POLICY.title); // Arabic untouched
  assert.equal(payload.content, POLICY.content);
});

// ---------- Arabic preserved while editing English ----------

test('editing only English keeps the Arabic fields byte-identical and flips dirty', () => {
  const base = policyForm(POLICY_EN, undefined);
  assert.equal(policyDirty(POLICY_EN, undefined), false); // untouched = clean
  const draft = { ...base, en: { ...base.en, title: 'New EN title' } };
  assert.equal(policyDirty(POLICY_EN, draft), true);
  const payload = policyPayload(draft);
  assert.equal(payload.title, 'شروط الخدمة');
  assert.equal(payload.content, 'النص العربي الكامل');
  assert.equal(payload.en.title, 'New EN title');
  assert.equal(payload.en.content, 'Full English text'); // other en field kept
});

// ---------- English preserved after save/reload ----------

test('save/reload round-trip: a saved document re-hydrates the SAME form', () => {
  // What the server stores after policyPayload(draft) is exactly payload
  // (en trims are idempotent) — reloading it must reproduce the form.
  const draft = {
    title: 'شروط الخدمة',
    content: 'النص العربي الكامل',
    en: { title: 'Terms of Service', content: 'Full English text' },
  };
  const savedDoc = { ...POLICY, ...policyPayload(draft) };
  const rehydrated = policyForm(savedDoc, undefined);
  assert.deepEqual(rehydrated, draft);
  assert.equal(policyDirty(savedDoc, undefined), false); // clean after reload
  // legacy doc without en re-hydrates to empty English, not undefined
  assert.deepEqual(policyForm(POLICY, undefined).en, { title: '', content: '' });
});

// ---------- unrelated settings preserved ----------

test('settings: the en slice carries ONLY the four identity fields — nothing technical', () => {
  const data = {
    siteName: 'LIGHT STORE',
    currencyConfig: { enabledCurrencies: ['usd', 'ils'] },
    logoGifUrl: 'https://s3/logo.gif',
    abuseLimits: { maxOpenTickets: 3 },
    en: { siteName: 'Light Store EN', subtitle: 'Premium', footerText: '', responseTime: '' },
  };
  const en = settingsEnForm(data);
  assert.deepEqual(Object.keys(en).sort(), [...SETTINGS_EN_FIELDS].sort());
  // currency/media/limits can never leak INTO the en object
  assert.equal('currencyConfig' in en, false);
  assert.equal('logoGifUrl' in en, false);
  assert.equal('abuseLimits' in en, false);
});

// ---------- no unsupported fields sent to the API ----------

test('settings payload: exactly the supported keys, trimmed, junk dropped', () => {
  const payload = settingsEnPayload({
    siteName: '  Light Store  ',
    subtitle: 'Premium Digital Services',
    footerText: '',
    responseTime: '24 - 48 hours',
    stripeSecretKey: 'sk_live_evil', // must be dropped
    discordToken: 'nope', // must be dropped
  });
  assert.deepEqual(payload, {
    siteName: 'Light Store',
    subtitle: 'Premium Digital Services',
    footerText: '',
    responseTime: '24 - 48 hours',
  });
  // absent en on a legacy settings doc → all-empty slice (Arabic fallback)
  assert.deepEqual(
    settingsEnForm({}),
    { siteName: '', subtitle: '', footerText: '', responseTime: '' }
  );
});
