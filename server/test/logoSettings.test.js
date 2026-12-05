// Tests for the admin-uploaded animated GIF store logo:
// validation (GIF only, both MIME and extension), media-system integration
// (managed prefix, usage protection), public-API sanitization, and the
// settings lifecycle against a throwaway database (skips without MongoDB).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import SiteSettings from '../models/SiteSettings.js';
import { isGifUpload } from '../routes/adminMedia.js';
import {
  uploadImageToS3,
  isImageKeyInUse,
  MANAGED_PREFIXES,
  GIF_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
} from '../lib/media.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI =
  process.env.TEST_MONGO_URI_LOGO || 'mongodb://127.0.0.1:27017/lightstore_test_logo';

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

// ---------- upload validation (no S3 / no DB needed) ----------

test('isGifUpload accepts a real gif (MIME + extension)', () => {
  assert.equal(isGifUpload({ mimetype: 'image/gif', originalname: 'logo.gif' }), true);
  assert.equal(isGifUpload({ mimetype: 'image/gif', originalname: 'LOGO.GIF' }), true);
});

test('isGifUpload rejects png/jpg/webp/svg and mismatched extensions', () => {
  assert.equal(isGifUpload({ mimetype: 'image/png', originalname: 'logo.png' }), false);
  assert.equal(isGifUpload({ mimetype: 'image/jpeg', originalname: 'logo.jpg' }), false);
  assert.equal(isGifUpload({ mimetype: 'image/webp', originalname: 'logo.webp' }), false);
  assert.equal(isGifUpload({ mimetype: 'image/svg+xml', originalname: 'logo.svg' }), false);
  // Right MIME, wrong extension — and vice versa — both rejected
  assert.equal(isGifUpload({ mimetype: 'image/gif', originalname: 'logo.png' }), false);
  assert.equal(isGifUpload({ mimetype: 'image/png', originalname: 'logo.gif' }), false);
  assert.equal(isGifUpload(null), false);
});

test('logo uploads go through the managed settings/ prefix', () => {
  assert.ok(MANAGED_PREFIXES.includes('settings/'));
  assert.deepEqual(GIF_IMAGE_TYPES, { 'image/gif': 'gif' });
});

test('uploadImageToS3 with gif-only types rejects other MIME types before any S3 call', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: Buffer.from('x'),
      mimeType: 'image/png',
      prefix: 'settings/',
      entityKey: 'logo',
      allowedTypes: GIF_IMAGE_TYPES,
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('uploadImageToS3 rejects oversized files before any S3 call', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: Buffer.alloc(MAX_IMAGE_BYTES + 1),
      mimeType: 'image/gif',
      prefix: 'settings/',
      entityKey: 'logo',
      allowedTypes: GIF_IMAGE_TYPES,
    }),
    (err) => err.code === 'IMAGE_TOO_LARGE'
  );
});

// ---------- public API shape (no DB needed) ----------

test('settings without logoGifUrl still work — defaults are empty strings', () => {
  const doc = new SiteSettings({});
  assert.equal(doc.logoGifUrl, '');
  assert.equal(doc.logoGifKey, '');
});

test('toPublicJSON exposes logoGifUrl but never logoGifKey or S3 internals', () => {
  const doc = new SiteSettings({
    logoGifUrl: 'https://cdn.example.com/settings/logo/123-abc.gif',
    logoGifKey: 'settings/logo/123-abc.gif',
  });
  const json = doc.toPublicJSON();
  assert.equal(json.logoGifUrl, 'https://cdn.example.com/settings/logo/123-abc.gif');
  assert.equal('logoGifKey' in json, false);
  const raw = JSON.stringify(json);
  assert.doesNotMatch(raw, /AWS|ACCESS_KEY|SECRET/i);
});

// ---------- site background image (same S3 lifecycle as the logo) ----------

test('background defaults: no image, lightest intensity', () => {
  const doc = new SiteSettings({});
  assert.equal(doc.backgroundImageUrl, '');
  assert.equal(doc.backgroundImageKey, '');
  assert.equal(doc.backgroundIntensity, 'light');
});

test('backgroundIntensity is a fixed allow-list', () => {
  for (const ok of ['light', 'medium', 'strong']) {
    assert.equal(new SiteSettings({ backgroundIntensity: ok }).validateSync(), undefined);
  }
  const bad = new SiteSettings({ backgroundIntensity: 'url(evil)' });
  assert.ok(bad.validateSync()?.errors?.backgroundIntensity);
});

test('toPublicJSON exposes background URL + intensity but never the S3 key', () => {
  const doc = new SiteSettings({
    backgroundImageUrl: 'https://cdn.example.com/settings/background/1-a.webp',
    backgroundImageKey: 'settings/background/1-a.webp',
    backgroundIntensity: 'medium',
  });
  const json = doc.toPublicJSON();
  assert.equal(json.backgroundImageUrl, 'https://cdn.example.com/settings/background/1-a.webp');
  assert.equal(json.backgroundIntensity, 'medium');
  assert.equal('backgroundImageKey' in json, false);
});

test('background key lifecycle: in use while set, free after delete', { skip }, async () => {
  const settings = await SiteSettings.getSingleton();
  settings.backgroundImageUrl = 'https://cdn.example.com/settings/background/2-b.webp';
  settings.backgroundImageKey = 'settings/background/2-b.webp';
  await settings.save();
  assert.equal(await isImageKeyInUse('settings/background/2-b.webp'), true);

  settings.backgroundImageUrl = '';
  settings.backgroundImageKey = '';
  await settings.save();
  assert.equal(await isImageKeyInUse('settings/background/2-b.webp'), false);
});

// ---------- admin-only protection ----------

test('logo endpoints are mounted behind requireAdmin (admin router order)', () => {
  const src = fs.readFileSync(path.resolve(here, '..', 'routes', 'admin.js'), 'utf8');
  const guard = src.indexOf('router.use(requireAdmin)');
  const media = src.indexOf('router.use(adminMediaRoutes)');
  assert.ok(guard !== -1 && media !== -1, 'both mounts must exist');
  assert.ok(guard < media, 'requireAdmin must run before the media routes');
});

// ---------- settings lifecycle (throwaway DB) ----------

test('saving and deleting the logo updates the singleton', { skip }, async () => {
  const settings = await SiteSettings.getSingleton();
  settings.logoGifUrl = 'https://cdn.example.com/settings/logo/1-a.gif';
  settings.logoGifKey = 'settings/logo/1-a.gif';
  await settings.save();

  let fresh = await SiteSettings.getSingleton();
  assert.equal(fresh.logoGifUrl, 'https://cdn.example.com/settings/logo/1-a.gif');

  // The active logo key counts as "in use" so orphan cleanup can never eat it
  assert.equal(await isImageKeyInUse('settings/logo/1-a.gif'), true);

  // Delete flow: clear both fields — the site falls back to the CSS logo
  fresh.logoGifUrl = '';
  fresh.logoGifKey = '';
  await fresh.save();
  fresh = await SiteSettings.getSingleton();
  assert.equal(fresh.logoGifUrl, '');
  assert.equal(fresh.logoGifKey, '');
  assert.equal(await isImageKeyInUse('settings/logo/1-a.gif'), false);
});
