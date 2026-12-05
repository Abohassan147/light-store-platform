// Bilingual SEO routing — regression coverage for the /en tree.
//
// Two bugs shipped together once: seoRender.js used localizeDoc without
// importing it (500 on every service/policy/portfolio/category page as soon
// as real documents existed), and seoPageHandler never stripped the /en
// prefix (every English URL 404'd). The original seoRoutes test missed both
// because its DB was empty — no document ever reached a localizeDoc branch —
// and because it called resolveSeo directly, below the prefix handling.
//
// So this file seeds REAL documents (service/policy/portfolio/category, with
// full, partial and absent `en` overlays) and drives the actual Express
// middleware, asserting on the rendered HTML. Own throwaway DB — parallel
// test files must never race.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { resolveSeo, seoPageHandler } from '../lib/seoRender.js';
import Service from '../models/Service.js';
import Category from '../models/Category.js';
import SitePolicy from '../models/SitePolicy.js';
import PortfolioItem from '../models/PortfolioItem.js';

let connected = false;
try {
  await mongoose.connect(
    process.env.TEST_MONGO_URI_SEO_I18N || 'mongodb://127.0.0.1:27017/lightstore_test_seo_i18n',
    { serverSelectionTimeoutMS: 2000 }
  );
  connected = true;
} catch {
  // MongoDB unavailable — self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

// ---------------------------------------------------------------------------
// Fixtures — every localizeDoc branch needs a real document to execute on.
// ---------------------------------------------------------------------------
if (connected) {
  await mongoose.connection.db.dropDatabase();

  const category = await Category.create({
    name: 'تصنيف الاختبار',
    slug: 'seo-cat',
    visible: true,
    en: { name: 'English Test Category' },
  });

  // Full overlay + a renamed slug (for the locale-preserving 301)
  await Service.create({
    title: 'خدمة الاختبار الكاملة',
    slug: 'seo-svc-full',
    slugHistory: ['seo-svc-old'],
    shortDescription: 'وصف عربي قصير للخدمة الكاملة',
    category: category._id,
    priceType: 'fixed',
    priceAmount: 10,
    en: {
      title: 'Full English Service',
      shortDescription: 'English short description for the full service',
    },
  });

  // Partial overlay — en.title only; every other field must fall back to Arabic
  await Service.create({
    title: 'خدمة الاختبار الجزئية',
    slug: 'seo-svc-partial',
    shortDescription: 'وصف عربي يجب أن يبقى في النسخة الإنجليزية',
    category: category._id,
    priceType: 'quote',
    en: { title: 'Partial English Title' },
  });

  await SitePolicy.create({
    key: 'terms',
    title: 'شروط الخدمة',
    content: 'محتوى الشروط بالعربية',
    isActive: true,
    en: { title: 'English Terms Title', content: 'English terms body content' },
  });

  await PortfolioItem.create({
    title: 'مشروع الاختبار',
    slug: 'seo-proj',
    description: 'وصف المشروع بالعربية',
    visible: true,
    en: { title: 'English Project Title' },
  });
}

// Drives the real middleware with a minimal req/res pair. Resolves with what
// the handler DID (send / redirect / next), so a thrown error — the exact
// shape of the missing-import bug — fails the test instead of hanging it.
function runHandler(path) {
  return new Promise((resolve, reject) => {
    const req = { method: 'GET', path, originalUrl: path, get: () => '', cookies: {} };
    const res = {
      statusCode: 200,
      body: null,
      redirectedTo: null,
      status(code) { this.statusCode = code; return this; },
      type() { return this; },
      send(body) { this.body = String(body); resolve(this); },
      redirect(code, url) { this.statusCode = code; this.redirectedTo = url; resolve(this); },
    };
    seoPageHandler(req, res, (err) => (err ? reject(err) : resolve({ fellThrough: true })));
  });
}

// ---------------------------------------------------------------------------
// resolveSeo with seeded documents — the localizeDoc branches themselves
// ---------------------------------------------------------------------------

test('seeded Arabic service detail resolves 200 with Arabic head content', { skip }, async () => {
  const { status, seo } = await resolveSeo('/services/seo-svc-full', 'ar');
  assert.equal(status, 200);
  assert.equal(seo.locale, 'ar');
  assert.ok(seo.title.includes('خدمة الاختبار الكاملة'), `title was: ${seo.title}`);
  assert.equal(seo.canonical, 'https://lightbuy.cloud/services/seo-svc-full');
});

test('English service detail uses the en overlay field-by-field', { skip }, async () => {
  const { status, seo } = await resolveSeo('/services/seo-svc-full', 'en');
  assert.equal(status, 200);
  assert.equal(seo.locale, 'en');
  assert.ok(seo.title.includes('Full English Service'), `title was: ${seo.title}`);
  assert.ok(
    seo.description.includes('English short description'),
    `description was: ${seo.description}`
  );
  assert.equal(seo.canonical, 'https://lightbuy.cloud/en/services/seo-svc-full');
});

test('missing individual en fields fall back to Arabic, not to empty', { skip }, async () => {
  const { status, seo } = await resolveSeo('/services/seo-svc-partial', 'en');
  assert.equal(status, 200);
  // en.title exists → used
  assert.ok(seo.title.includes('Partial English Title'), `title was: ${seo.title}`);
  // en.shortDescription is absent → the Arabic base must survive
  assert.ok(/[؀-ۿ]/.test(seo.description), `description was: ${seo.description}`);
});

test('policy resolves in both locales with the right localizeDoc output', { skip }, async () => {
  const ar = await resolveSeo('/terms', 'ar');
  assert.equal(ar.status, 200);
  assert.ok(ar.seo.title.includes('شروط الخدمة'), `ar title was: ${ar.seo.title}`);

  const en = await resolveSeo('/terms', 'en');
  assert.equal(en.status, 200);
  assert.ok(en.seo.title.includes('English Terms Title'), `en title was: ${en.seo.title}`);
  assert.ok(
    en.seo.description.includes('English terms body'),
    `en description was: ${en.seo.description}`
  );
});

test('portfolio item resolves in both locales', { skip }, async () => {
  const ar = await resolveSeo('/portfolio/seo-proj', 'ar');
  assert.equal(ar.status, 200);
  assert.ok(ar.seo.title.includes('مشروع الاختبار'), `ar title was: ${ar.seo.title}`);

  const en = await resolveSeo('/portfolio/seo-proj', 'en');
  assert.equal(en.status, 200);
  assert.ok(en.seo.title.includes('English Project Title'), `en title was: ${en.seo.title}`);
});

test('category page resolves in both locales (category + its services localized)', { skip }, async () => {
  const ar = await resolveSeo('/categories/seo-cat', 'ar');
  assert.equal(ar.status, 200);
  assert.ok(ar.seo.title.includes('تصنيف الاختبار'), `ar title was: ${ar.seo.title}`);

  const en = await resolveSeo('/categories/seo-cat', 'en');
  assert.equal(en.status, 200);
  assert.ok(en.seo.title.includes('English Test Category'), `en title was: ${en.seo.title}`);
});

// ---------------------------------------------------------------------------
// seoPageHandler — the /en prefix wiring the resolveSeo-only test sat below
// ---------------------------------------------------------------------------

test('handler serves the Arabic tree: 200, lang="ar" dir="rtl"', { skip }, async () => {
  const res = await runHandler('/services/seo-svc-full');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<html lang="ar" dir="rtl"/);
  assert.ok(res.body.includes('خدمة الاختبار الكاملة'));
});

test('handler serves the English tree: /en/… is 200, lang="en" dir="ltr"', { skip }, async () => {
  const res = await runHandler('/en/services/seo-svc-full');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<html lang="en" dir="ltr"/);
  assert.ok(res.body.includes('Full English Service'));
});

test('the /en prefix is stripped exactly once: canonical keeps ONE /en', { skip }, async () => {
  const res = await runHandler('/en/services');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<link rel="canonical" href="https://lightbuy.cloud/en/services" />'));
  assert.ok(!res.body.includes('/en/en/'), 'no double prefix may ever be emitted');
});

test('/en/en/… does not resolve — double prefix is a 404', { skip }, async () => {
  const res = await runHandler('/en/en/services');
  assert.equal(res.statusCode, 404);
});

test('renamed-slug redirects preserve the selected locale', { skip }, async () => {
  const ar = await runHandler('/services/seo-svc-old');
  assert.equal(ar.statusCode, 301);
  assert.equal(ar.redirectedTo, '/services/seo-svc-full');

  const en = await runHandler('/en/services/seo-svc-old');
  assert.equal(en.statusCode, 301);
  assert.equal(en.redirectedTo, '/en/services/seo-svc-full');
});

test('canonical + hreflang ar/en/x-default are emitted correctly on both trees', { skip }, async () => {
  for (const [path, canonical] of [
    ['/services', 'https://lightbuy.cloud/services'],
    ['/en/services', 'https://lightbuy.cloud/en/services'],
  ]) {
    const res = await runHandler(path);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.includes(`<link rel="canonical" href="${canonical}" />`), path);
    // Both language versions advertise the SAME alternates; x-default → Arabic
    assert.ok(res.body.includes('hreflang="ar" href="https://lightbuy.cloud/services"'), path);
    assert.ok(res.body.includes('hreflang="en" href="https://lightbuy.cloud/en/services"'), path);
    assert.ok(res.body.includes('hreflang="x-default" href="https://lightbuy.cloud/services"'), path);
    // Exactly one canonical and one <title> — duplicated head tags confuse crawlers
    assert.equal(res.body.match(/rel="canonical"/g).length, 1, path);
    assert.equal(res.body.match(/<title>/g).length, 1, path);
  }
});

test('no route 500s: every seeded page answers 200/301/404 in both locales', { skip }, async () => {
  const pages = [
    '/', '/services', '/categories', '/portfolio', '/contact', '/terms',
    '/services/seo-svc-full', '/services/seo-svc-partial', '/services/seo-svc-old',
    '/portfolio/seo-proj', '/categories/seo-cat', '/cart', '/no-such-page',
  ];
  for (const bare of pages) {
    for (const path of [bare, bare === '/' ? '/en' : `/en${bare}`]) {
      // runHandler rejects if the handler called next(err) — the 500 path
      const res = await runHandler(path);
      assert.ok(
        [200, 301, 404].includes(res.statusCode),
        `${path} answered ${res.statusCode}`
      );
    }
  }
});

test.after(async () => {
  if (connected) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
