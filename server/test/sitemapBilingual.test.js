// Bilingual sitemap + robots contract (lib/seoRender.js): every indexable
// bare path appears TWICE (Arabic unprefixed + /en twin), each entry carries
// the ar/en/x-default hreflang triple, private routes never appear, and
// robots.txt disallows the private areas under BOTH trees.
//
// buildSitemap reads Mongo, so this file seeds its own throwaway DB and
// self-skips when MongoDB is unreachable (same pattern as the other
// integration suites).
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { buildSitemap, robotsTxt } from '../lib/seoRender.js';
import Service from '../models/Service.js';
import Category from '../models/Category.js';
import PortfolioItem from '../models/PortfolioItem.js';

let connected = false;
try {
  await mongoose.connect(
    process.env.TEST_MONGO_URI_SITEMAP || 'mongodb://127.0.0.1:27017/lightstore_test_sitemap',
    { serverSelectionTimeoutMS: 2000 }
  );
  connected = true;
} catch {
  // MongoDB unavailable — the sitemap tests self-skip; robots tests are pure
}
const skip = !connected && 'MongoDB not reachable — sitemap integration tests skipped';

let xml = '';
if (connected) {
  await mongoose.connection.db.dropDatabase();
  const cat = await Category.create({ name: 'قسم', slug: 'map-cat', visible: true });
  await Category.create({ name: 'مخفي', slug: 'map-hidden', visible: false });
  await Service.create({
    title: 'خدمة الخريطة',
    slug: 'map-svc',
    shortDescription: 'وصف',
    category: cat._id,
  });
  await PortfolioItem.create({ title: 'مشروع الخريطة', slug: 'map-proj', visible: true });
  xml = await buildSitemap();
  await mongoose.disconnect();
}

const locs = () => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

test('every indexable page appears as an Arabic URL AND its /en twin', { skip }, () => {
  const all = locs();
  for (const bare of [
    '/', '/services', '/categories', '/portfolio', '/contact',
    '/services/map-svc', '/categories/map-cat', '/portfolio/map-proj',
    '/terms', '/refund-policy', '/privacy-policy',
    '/acceptable-use-policy', '/support-policy', '/cookie-policy',
  ]) {
    const ar = `https://lightbuy.cloud${bare === '/' ? '/' : bare}`;
    const en = `https://lightbuy.cloud${bare === '/' ? '/en' : `/en${bare}`}`;
    assert.ok(all.includes(ar), `missing ar loc ${ar}`);
    assert.ok(all.includes(en), `missing en loc ${en}`);
  }
});

test('each <url> carries the full ar/en/x-default hreflang triple', { skip }, () => {
  const urlBlocks = xml.split('<url>').slice(1);
  assert.ok(urlBlocks.length > 0);
  for (const block of urlBlocks) {
    assert.match(block, /hreflang="ar"/);
    assert.match(block, /hreflang="en"/);
    assert.match(block, /hreflang="x-default"/);
  }
  // x-default points at the ARABIC (unprefixed) URL — the store default
  const xDefaults = [...xml.matchAll(/hreflang="x-default" href="([^"]+)"/g)].map((m) => m[1]);
  for (const href of xDefaults) {
    assert.equal(/\/en(\/|$)/.test(href.replace('https://lightbuy.cloud', '')), false, href);
  }
});

test('no duplicates, no private routes, no hidden categories, xhtml namespace declared', { skip }, () => {
  const all = locs();
  assert.equal(new Set(all).size, all.length, 'duplicate <loc> entries');
  for (const fragment of ['/cart', '/checkout', '/account', '/admin', '/login', '/orders', 'map-hidden']) {
    assert.equal(all.some((u) => u.includes(fragment)), false, `private/hidden leaked: ${fragment}`);
  }
  assert.match(xml, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
});

// ---------- robots.txt (pure — always runs) ----------

test('robots disallows every private area under BOTH language trees', () => {
  const txt = robotsTxt();
  for (const p of ['/account', '/cart', '/orders', '/checkout', '/payment', '/tickets', '/login', '/dashboard']) {
    assert.ok(txt.includes(`Disallow: ${p}`), `missing Disallow ${p}`);
    assert.ok(txt.includes(`Disallow: /en${p}`), `missing Disallow /en${p}`);
  }
  assert.ok(txt.includes('Disallow: /admin'));
  assert.ok(txt.includes('Disallow: /*/order$'));
  assert.ok(txt.includes('Disallow: /en/*/order$'));
});

test('robots keeps the public pages of both trees crawlable', () => {
  const txt = robotsTxt();
  for (const p of ['/services', '/categories', '/portfolio', '/contact']) {
    assert.ok(txt.includes(`Allow: ${p}`));
    assert.ok(txt.includes(`Allow: /en${p}`));
  }
  assert.ok(txt.includes('Allow: /$'));
  assert.ok(txt.includes('Allow: /en$'));
  assert.ok(txt.includes('Sitemap: https://lightbuy.cloud/sitemap.xml'));
});
