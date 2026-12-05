import crypto from 'crypto';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import Service from '../models/Service.js';
import PortfolioItem from '../models/PortfolioItem.js';
import SiteSettings from '../models/SiteSettings.js';
import HomepageAd from '../models/HomepageAd.js';
import HomeGroup from '../models/HomeGroup.js';
import Category from '../models/Category.js';

// The ONLY prefixes this service is allowed to touch. Cleanup and delete both
// refuse anything outside them, so unrelated bucket contents are never at risk.
// Prefixes this app owns and may delete from. New uploads only ever go to
// prefixes the bucket policy exposes publicly (a private prefix uploads fine
// but 403s for visitors). homepage/groups/ and categories/ are retained here
// only so leftovers from the short-lived earlier layout stay cleanable.
export const MANAGED_PREFIXES = [
  'services/',
  'portfolio/',
  'settings/',
  'homepage/banners/',
  'homepage/groups/',
  'categories/',
];

export const ALLOWED_IMAGE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// What the file ACTUALLY is, read from its first bytes — independent of what
// the uploader claimed.
//
// Why this exists: multer's fileFilter can only see `file.mimetype`, which is
// the Content-Type the client wrote on its own multipart part. It is a plain
// request header, so it proves nothing: `curl -F 'image=@shell.php;type=image/png'`
// walks straight through an allow-list that only reads that field. The declared
// type then decided the stored extension and the S3 ContentType, so a forged
// header was enough to choose how the object would later be served.
//
// The practical blast radius here is small on purpose — uploads sit behind
// requireAdmin, S3 serves these keys as static objects and never executes them,
// and the extension comes from our own allow-list table rather than the
// filename. This closes the hole anyway: it is the difference between "cannot
// be exploited today" and "is not a lie we depend on".
//
// Signatures are deliberately the short, universally-agreed prefixes. Anything
// longer starts rejecting valid encoder output; anything shorter collides.
// Returns the canonical MIME string, or null when the bytes match nothing we
// accept (SVG included — it is script-capable and has no business passing).
export function detectImageType(buffer) {
  if (!buffer) return null;
  let b;
  try {
    b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  } catch {
    return null;
  }
  // PNG: the 8-byte signature, whose CR/LF/EOF bytes also catch transfer mangling
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: SOI + the start of the first marker. The byte after FF D8 FF varies
  // by encoder (JFIF E0, EXIF E1, bare DQT DB, Adobe EE), so it is not pinned.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: only the two published versions
  if (b.length >= 6) {
    const magic = b.toString('ascii', 0, 6);
    if (magic === 'GIF87a' || magic === 'GIF89a') return 'image/gif';
  }
  // WebP is a RIFF container, so BOTH halves are required — 'RIFF' alone is
  // also WAV/AVI, and a bare 'WEBP' at offset 8 is not a container at all.
  if (
    b.length >= 12 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

// Intrinsic pixel size read straight from the file header — no image library
// needed for the three formats we accept. Banner <img> tags carry these as
// width/height attributes so the browser reserves the right space before the
// file arrives: without that a full-width banner has zero height, which both
// shifts the layout and stops lazy loading from ever firing.
// Returns { width, height } or null when the header cannot be parsed.
export function readImageSize(buffer, mimeType) {
  try {
    const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (mimeType === 'image/png') {
      // 8-byte signature + IHDR length/type, then width/height as uint32be
      if (b.length < 24 || b.toString('ascii', 12, 16) !== 'IHDR') return null;
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (mimeType === 'image/jpeg') {
      let i = 2; // skip SOI
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        // SOFn frame headers carry the dimensions; DHT/JPG/DAC share the range
        const isSof =
          marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
        if (isSof) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        if (len < 2) return null;
        i += 2 + len;
      }
      return null;
    }
    if (mimeType === 'image/webp') {
      if (b.length < 30 || b.toString('ascii', 8, 12) !== 'WEBP') return null;
      const chunk = b.toString('ascii', 12, 16);
      if (chunk === 'VP8X') {
        return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
      }
      if (chunk === 'VP8 ') {
        return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      }
      if (chunk === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    return null;
  } catch {
    return null;
  }
}

// The animated store logo accepts GIF ONLY (static formats are rejected there)
export const GIF_IMAGE_TYPES = {
  'image/gif': 'gif',
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

let client = null;

// Canonical names: AWS_S3_BUCKET / AWS_S3_PUBLIC_BASE_URL.
// S3_BUCKET / S3_PUBLIC_BASE_URL are accepted as fallbacks.
// The bucket value may be a plain name OR a full bucket URL like
// https://<bucket>.s3.<region>.amazonaws.com — the name is extracted.
function bucket() {
  const raw = String(process.env.AWS_S3_BUCKET || process.env.S3_BUCKET || '').trim();
  const asUrl = raw.match(/^https?:\/\/([a-z0-9.-]+?)\.s3[.-][a-z0-9-]+\.amazonaws\.com\/?$/i);
  return asUrl ? asUrl[1] : raw;
}

function publicBaseUrl() {
  return process.env.AWS_S3_PUBLIC_BASE_URL || process.env.S3_PUBLIC_BASE_URL || '';
}

export function isS3Configured() {
  return Boolean(
    process.env.AWS_REGION &&
      process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY &&
      bucket()
  );
}

function getClient() {
  if (!isS3Configured()) {
    const err = new Error('S3 is not configured');
    err.code = 'S3_NOT_CONFIGURED';
    throw err;
  }
  if (!client) {
    client = new S3Client({
      region: process.env.AWS_REGION,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });
  }
  return client;
}

// Public URL for a key — AWS_S3_PUBLIC_BASE_URL supports CloudFront/custom domains
export function publicUrlForKey(key) {
  const base =
    publicBaseUrl() || `https://${bucket()}.s3.${process.env.AWS_REGION}.amazonaws.com`;
  return `${base.replace(/\/+$/, '')}/${key}`;
}

function isManagedKey(key) {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    !key.includes('..') &&
    MANAGED_PREFIXES.some((p) => key.startsWith(p))
  );
}

// Filenames are never taken from the original upload name:
// <prefix><entity-slug-or-id>/<timestamp>-<random>.<ext>
function buildKey(prefix, entityKey, ext) {
  const safeEntity = String(entityKey || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';
  const random = crypto.randomBytes(6).toString('hex');
  return `${prefix}${safeEntity}/${Date.now()}-${random}.${ext}`;
}

// ---------- Upload / delete ----------

export async function uploadImageToS3({
  buffer,
  mimeType,
  prefix,
  entityKey,
  allowedTypes = ALLOWED_IMAGE_TYPES,
}) {
  if (!MANAGED_PREFIXES.includes(prefix)) {
    throw new Error(`Refusing to upload outside managed prefixes: ${prefix}`);
  }
  if (!allowedTypes[mimeType]) {
    const err = new Error('Unsupported image type');
    err.code = 'BAD_IMAGE_TYPE';
    throw err;
  }
  if (!buffer?.length || buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Image too large');
    err.code = 'IMAGE_TOO_LARGE';
    throw err;
  }
  // The declared type passed the allow-list above; now make it prove itself.
  // Every upload route funnels through here, so this one gate covers all of
  // them — services, portfolio, galleries, banners, ads, logo and background.
  // The check is equality, not membership: a genuine JPEG declared as
  // image/png is refused too, because the declaration is what picks the stored
  // extension and the S3 ContentType, and a mismatch there serves broken files.
  const actualType = detectImageType(buffer);
  if (actualType !== mimeType) {
    const err = new Error('Unsupported image type');
    err.code = 'BAD_IMAGE_TYPE';
    throw err;
  }
  const key = buildKey(prefix, entityKey, allowedTypes[mimeType]);
  await getClient().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: buffer,
      ContentType: mimeType,
      CacheControl: 'public, max-age=31536000, immutable',
    })
  );
  return { key, url: publicUrlForKey(key) };
}

export async function deleteImageFromS3(key) {
  if (!isManagedKey(key)) {
    throw new Error(`Refusing to delete unmanaged S3 key: ${key}`);
  }
  await getClient().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

// ---------- Usage checks ----------

export async function isImageKeyInUse(
  key,
  { excludeService, excludePortfolio, excludeAd, excludeHomeGroup, excludeCategory } = {}
) {
  if (!key) return false;
  const serviceQuery = { imageKey: key };
  // A portfolio item uses a key as its cover OR inside its gallery
  const portfolioQuery = { $or: [{ imageKey: key }, { 'gallery.key': key }] };
  const adQuery = { $or: [{ desktopImageKey: key }, { mobileImageKey: key }] };
  const groupQuery = { imageKey: key };
  const categoryQuery = { imageKey: key };
  if (excludeService) serviceQuery._id = { $ne: excludeService };
  if (excludePortfolio) portfolioQuery._id = { $ne: excludePortfolio };
  if (excludeAd) adQuery._id = { $ne: excludeAd };
  if (excludeHomeGroup) groupQuery._id = { $ne: excludeHomeGroup };
  if (excludeCategory) categoryQuery._id = { $ne: excludeCategory };
  const [inService, inPortfolio, inSettings, inAd, inGroup, inCategory] = await Promise.all([
    Service.exists(serviceQuery),
    PortfolioItem.exists(portfolioQuery),
    SiteSettings.exists({ $or: [{ logoGifKey: key }, { backgroundImageKey: key }] }),
    HomepageAd.exists(adQuery),
    HomeGroup.exists(groupQuery),
    Category.exists(categoryQuery),
  ]);
  return Boolean(inService || inPortfolio || inSettings || inAd || inGroup || inCategory);
}

// Replace/delete flows call this AFTER the DB update succeeded: the old key is
// removed only when nothing references it anymore. Failures are logged, never
// thrown — a leftover S3 object is recoverable via cleanup; a failed request isn't.
export async function deleteImageIfUnused(key, excludes = {}) {
  try {
    if (!isManagedKey(key)) return false;
    if (await isImageKeyInUse(key, excludes)) return false;
    await deleteImageFromS3(key);
    return true;
  } catch (err) {
    console.error(`Failed to delete old S3 image ${key}:`, err.message);
    return false;
  }
}

// ---------- Orphan scan / cleanup ----------

export async function listManagedS3Objects() {
  const objects = [];
  for (const prefix of MANAGED_PREFIXES) {
    let ContinuationToken;
    do {
      const page = await getClient().send(
        new ListObjectsV2Command({
          Bucket: bucket(),
          Prefix: prefix,
          ContinuationToken,
        })
      );
      for (const obj of page.Contents || []) {
        objects.push({ key: obj.Key, size: obj.Size, lastModified: obj.LastModified });
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
  }
  return objects;
}

async function usedImageKeys() {
  // $nin covers documents created before the field existed (missing/null)
  const [services, portfolio, settings, ads, groups, categories] = await Promise.all([
    Service.find({ imageKey: { $nin: ['', null] } }).select('imageKey'),
    PortfolioItem.find({
      $or: [{ imageKey: { $nin: ['', null] } }, { 'gallery.key': { $nin: ['', null] } }],
    }).select('imageKey gallery.key'),
    SiteSettings.find({
      $or: [
        { logoGifKey: { $nin: ['', null] } },
        { backgroundImageKey: { $nin: ['', null] } },
      ],
    }).select('logoGifKey backgroundImageKey'),
    HomepageAd.find({
      $or: [{ desktopImageKey: { $nin: ['', null] } }, { mobileImageKey: { $nin: ['', null] } }],
    }).select('desktopImageKey mobileImageKey'),
    HomeGroup.find({ imageKey: { $nin: ['', null] } }).select('imageKey'),
    Category.find({ imageKey: { $nin: ['', null] } }).select('imageKey'),
  ]);
  return new Set(
    [
      ...services.map((s) => s.imageKey),
      ...portfolio.flatMap((p) => [p.imageKey, ...(p.gallery || []).map((g) => g.key)]),
      ...settings.flatMap((s) => [s.logoGifKey, s.backgroundImageKey]),
      ...ads.flatMap((a) => [a.desktopImageKey, a.mobileImageKey]),
      ...groups.map((g) => g.imageKey),
      ...categories.map((c) => c.imageKey),
    ].filter(Boolean)
  );
}

// Dry run: every object under managed prefixes whose key no DB record references
export async function findOrphanImages() {
  const [objects, used] = await Promise.all([listManagedS3Objects(), usedImageKeys()]);
  const orphans = objects.filter((o) => !used.has(o.key));
  return {
    scannedPrefixes: MANAGED_PREFIXES,
    totalObjects: objects.length,
    usedKeys: used.size,
    orphans,
    orphanCount: orphans.length,
    orphanBytes: orphans.reduce((sum, o) => sum + (o.size || 0), 0),
  };
}

export async function cleanupOrphanImages() {
  const report = await findOrphanImages();
  // Defense in depth: re-filter through the managed-key guard before deleting
  const keys = report.orphans.map((o) => o.key).filter(isManagedKey);
  let deleted = 0;
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    const result = await getClient().send(
      new DeleteObjectsCommand({
        Bucket: bucket(),
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      })
    );
    deleted += batch.length - (result.Errors?.length || 0);
    if (result.Errors?.length) {
      console.error('S3 cleanup errors:', result.Errors.map((e) => e.Key).join(', '));
    }
  }
  return {
    deleted,
    requested: keys.length,
    freedBytes: report.orphanBytes,
  };
}
