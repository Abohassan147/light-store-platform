// Tests for the admin-managed homepage ads system: link sanitization,
// public-API shape (no S3 keys), schedule-window filtering, media-system
// integration (managed prefix, usage protection) and admin guard order.
// DB-backed tests run against a throwaway database (skip without MongoDB).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import HomepageAd, {
  AD_PLACEMENTS,
  AD_BACKGROUNDS,
  LEGACY_PLACEMENTS,
  normalizePlacement,
  sanitizeAdLink,
} from '../models/HomepageAd.js';
import { isImageKeyInUse, MANAGED_PREFIXES, uploadImageToS3 } from '../lib/media.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI =
  process.env.TEST_MONGO_URI_ADS || 'mongodb://127.0.0.1:27017/lightstore_test_ads';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — DB-backed tests below self-skip
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

test.after(async () => {
  if (connected) await mongoose.disconnect();
});

// ---------- link sanitization (no DB needed) ----------

test('sanitizeAdLink accepts internal paths and https URLs only', () => {
  assert.equal(sanitizeAdLink('/services?category=steam'), '/services?category=steam');
  assert.equal(sanitizeAdLink('https://example.com/offer'), 'https://example.com/offer');
  assert.equal(sanitizeAdLink(''), '');
  assert.equal(sanitizeAdLink(undefined), '');
});

test('sanitizeAdLink rejects unsafe links', () => {
  assert.equal(sanitizeAdLink('javascript:alert(1)'), null);
  assert.equal(sanitizeAdLink('http://insecure.example.com'), null);
  assert.equal(sanitizeAdLink('//evil.example.com'), null);
  assert.equal(sanitizeAdLink('data:text/html,x'), null);
  assert.equal(sanitizeAdLink('ftp://example.com'), null);
});

// ---------- schema shape (no DB needed) ----------

test('placements and backgrounds are fixed allow-lists', () => {
  assert.deepEqual(AD_PLACEMENTS, [
    'top_ticker',
    'hero_main',
    'left_rail',
    'right_rail',
    'mid_page',
    'category_spotlight',
  ]);
  assert.ok(AD_BACKGROUNDS.includes(''));
});

test('legacy placements normalize to canonical values and stay readable', () => {
  assert.equal(normalizePlacement('hero'), 'hero_main');
  assert.equal(normalizePlacement('between_sections'), 'mid_page');
  assert.equal(normalizePlacement('sidebar'), 'mid_page');
  // pre-rail side placements land on the matching full-height rail
  assert.equal(normalizePlacement('hero_side_top'), 'right_rail');
  assert.equal(normalizePlacement('hero_side_bottom'), 'left_rail');
  assert.equal(normalizePlacement('right_rail'), 'right_rail');
  // every legacy target must itself be canonical
  for (const target of Object.values(LEGACY_PLACEMENTS)) {
    assert.ok(AD_PLACEMENTS.includes(target));
  }
  // old documents still pass schema validation
  const legacyAd = new HomepageAd({ title: 'قديم', placement: 'between_sections' });
  assert.equal(legacyAd.validateSync()?.errors?.placement, undefined);
  // ...and their public shape reports the canonical placement
  assert.equal(legacyAd.toPublicJSON().placement, 'mid_page');
});

test('toPublicJSON exposes images but never S3 keys', () => {
  const ad = new HomepageAd({
    title: 'عرض ستيم',
    placement: 'hero_main',
    desktopImage: 'https://cdn.example.com/homepage/banners/x/1-a.webp',
    desktopImageKey: 'homepage/banners/x/1-a.webp',
    mobileImage: 'https://cdn.example.com/homepage/banners/x/1-b.webp',
    mobileImageKey: 'homepage/banners/x/1-b.webp',
  });
  const json = ad.toPublicJSON();
  assert.equal(json.desktopImage, 'https://cdn.example.com/homepage/banners/x/1-a.webp');
  assert.equal(json.mobileImage, 'https://cdn.example.com/homepage/banners/x/1-b.webp');
  assert.equal('desktopImageKey' in json, false);
  assert.equal('mobileImageKey' in json, false);
});

test('invalid placement or background is rejected by the schema', () => {
  const bad = new HomepageAd({ title: 'x', placement: 'popup' });
  const err = bad.validateSync();
  assert.ok(err?.errors?.placement);
  const badBg = new HomepageAd({ title: 'x', placement: 'hero', background: 'url(evil)' });
  assert.ok(badBg.validateSync()?.errors?.background);
});

// ---------- media system integration ----------

test('homepage banners live under a managed S3 prefix', () => {
  assert.ok(MANAGED_PREFIXES.includes('homepage/banners/'));
});

test('uploads outside managed prefixes are refused before any S3 call', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: Buffer.from('x'),
      mimeType: 'image/png',
      prefix: 'homepage/other/',
      entityKey: 'ad',
    }),
    /managed prefixes/
  );
});

// ---------- admin-only protection ----------

test('homepage-ads admin routes are mounted behind requireAdmin', () => {
  const src = fs.readFileSync(path.resolve(here, '..', 'routes', 'admin.js'), 'utf8');
  const guard = src.indexOf('router.use(requireAdmin)');
  const ads = src.indexOf('router.use(adminHomepageAdsRoutes)');
  assert.ok(guard !== -1 && ads !== -1, 'both mounts must exist');
  assert.ok(guard < ads, 'requireAdmin must run before the homepage-ads routes');
});

// ---------- schedule window + usage protection (throwaway DB) ----------

test('activeFilter shows only live ads', { skip }, async () => {
  const now = new Date('2026-07-11T12:00:00Z');
  const hour = 60 * 60 * 1000;
  await HomepageAd.create([
    { title: 'live-no-window', placement: 'hero_main' },
    {
      title: 'live-inside-window',
      placement: 'hero',
      startAt: new Date(now.getTime() - hour),
      endAt: new Date(now.getTime() + hour),
    },
    { title: 'disabled', placement: 'hero', isActive: false },
    { title: 'not-started', placement: 'hero', startAt: new Date(now.getTime() + hour) },
    { title: 'expired', placement: 'hero', endAt: new Date(now.getTime() - hour) },
  ]);
  const live = await HomepageAd.find(HomepageAd.activeFilter(now));
  const titles = live.map((a) => a.title).sort();
  assert.deepEqual(titles, ['live-inside-window', 'live-no-window']);
});

test('ad image keys count as in use for orphan cleanup', { skip }, async () => {
  const ad = await HomepageAd.create({
    title: 'مع صور',
    placement: 'between_sections',
    desktopImageKey: 'homepage/banners/a/1-d.webp',
    mobileImageKey: 'homepage/banners/a/1-m.webp',
  });
  assert.equal(await isImageKeyInUse('homepage/banners/a/1-d.webp'), true);
  assert.equal(await isImageKeyInUse('homepage/banners/a/1-m.webp'), true);
  // excludeAd lets replace flows ignore the ad being edited
  assert.equal(
    await isImageKeyInUse('homepage/banners/a/1-d.webp', { excludeAd: ad._id }),
    false
  );
  await ad.deleteOne();
  assert.equal(await isImageKeyInUse('homepage/banners/a/1-d.webp'), false);
});
