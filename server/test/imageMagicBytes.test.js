import test from 'node:test';
import assert from 'node:assert/strict';
import { detectImageType, uploadImageToS3 } from '../lib/media.js';

/* The upload allow-list used to trust `file.mimetype`, which is nothing but the
   Content-Type header the client wrote on the multipart part — entirely
   forgeable. These cover the byte-level gate that now backs it up. */

function pngBytes() {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write('IHDR', 12, 'ascii');
  return b;
}

function jpegBytes(thirdByte = 0xe0) {
  const b = Buffer.alloc(64);
  Buffer.from([0xff, 0xd8, 0xff, thirdByte]).copy(b, 0);
  return b;
}

function webpBytes() {
  const b = Buffer.alloc(64);
  b.write('RIFF', 0, 'ascii');
  b.write('WEBP', 8, 'ascii');
  b.write('VP8X', 12, 'ascii');
  return b;
}

function gifBytes(version = 'GIF89a') {
  const b = Buffer.alloc(64);
  b.write(version, 0, 'ascii');
  return b;
}

// ---------- detectImageType ----------

test('detectImageType reads the real format out of the file header', () => {
  assert.equal(detectImageType(pngBytes()), 'image/png');
  assert.equal(detectImageType(jpegBytes()), 'image/jpeg');
  assert.equal(detectImageType(webpBytes()), 'image/webp');
  assert.equal(detectImageType(gifBytes('GIF89a')), 'image/gif');
  assert.equal(detectImageType(gifBytes('GIF87a')), 'image/gif');
});

test('detectImageType accepts any JPEG APPn/DQT third byte', () => {
  // FF D8 FF is the whole signature — the byte after it is the first marker
  // and varies by encoder (JFIF E0, EXIF E1, raw DQT DB, Adobe EE...).
  for (const marker of [0xe0, 0xe1, 0xdb, 0xee, 0xfe]) {
    assert.equal(detectImageType(jpegBytes(marker)), 'image/jpeg');
  }
});

test('detectImageType returns null for anything that is not a known image', () => {
  assert.equal(detectImageType(Buffer.from('just plain text, definitely not a png')), null);
  assert.equal(detectImageType(Buffer.alloc(64)), null); // all zeroes
  assert.equal(detectImageType(Buffer.alloc(0)), null);
  assert.equal(detectImageType(null), null);
  assert.equal(detectImageType(undefined), null);
});

test('detectImageType never reports SVG as an image — it stays banned', () => {
  // SVG is script-capable, so it must not be smuggled in under any declared type
  assert.equal(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(detectImageType(Buffer.from('<?xml version="1.0"?><svg onload="x()"/>')), null);
});

test('detectImageType requires BOTH RIFF and WEBP for a webp', () => {
  const riffOnly = Buffer.alloc(64);
  riffOnly.write('RIFF', 0, 'ascii');
  riffOnly.write('WAVE', 8, 'ascii'); // a real RIFF container, but audio
  assert.equal(detectImageType(riffOnly), null);

  const webpNoRiff = Buffer.alloc(64);
  webpNoRiff.write('WEBP', 8, 'ascii');
  assert.equal(detectImageType(webpNoRiff), null);
});

test('detectImageType does not read past a truncated header', () => {
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e])), null); // partial PNG
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8])), null); // SOI with no marker
  assert.equal(detectImageType(Buffer.from('RIFF')), null); // no room for 'WEBP'
});

// ---------- uploadImageToS3 gate ----------

// Every route funnels through uploadImageToS3, so the gate lives there: one
// chokepoint instead of one check per route. All of these are refused before
// any S3 client is built, so they run without AWS credentials.

test('bytes that do not match the declared type are refused', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: Buffer.from('this is not a png, whatever the header claims'),
      mimeType: 'image/png',
      prefix: 'services/',
      entityKey: 'svc',
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('a real image relabelled as another allowed type is still refused', async () => {
  // A genuine JPEG uploaded as image/png would otherwise be stored with the
  // wrong extension and Content-Type, and serve broken to every visitor.
  await assert.rejects(
    uploadImageToS3({
      buffer: jpegBytes(),
      mimeType: 'image/png',
      prefix: 'services/',
      entityKey: 'svc',
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('SVG bytes declared as image/png are refused', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      mimeType: 'image/png',
      prefix: 'services/',
      entityKey: 'svc',
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('a GIF smuggled into the static-image routes is refused', async () => {
  // The static routes pass ALLOWED_IMAGE_TYPES (no gif); only the logo route
  // opts into GIF_IMAGE_TYPES. Declaring image/png over real GIF bytes must not
  // slip an animated file into a banner slot.
  await assert.rejects(
    uploadImageToS3({
      buffer: gifBytes(),
      mimeType: 'image/png',
      prefix: 'services/',
      entityKey: 'svc',
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('matching bytes pass the gate and reach the S3 client', async () => {
  // S3 is unconfigured in tests, so getting as far as S3_NOT_CONFIGURED is the
  // proof that the byte check accepted the file rather than rejecting it.
  for (const [buffer, mimeType] of [
    [pngBytes(), 'image/png'],
    [jpegBytes(), 'image/jpeg'],
    [webpBytes(), 'image/webp'],
  ]) {
    await assert.rejects(
      uploadImageToS3({ buffer, mimeType, prefix: 'services/', entityKey: 'svc' }),
      (err) => err.code === 'S3_NOT_CONFIGURED',
      `${mimeType} should have passed the magic-byte gate`
    );
  }
});

test('the logo route opts into GIF and real GIF bytes pass', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: gifBytes(),
      mimeType: 'image/gif',
      prefix: 'settings/',
      entityKey: 'logo',
      allowedTypes: { 'image/gif': 'gif' },
    }),
    (err) => err.code === 'S3_NOT_CONFIGURED',
    'a real gif should have passed the magic-byte gate'
  );
});

test('a PNG relabelled as image/gif cannot become the animated logo', async () => {
  await assert.rejects(
    uploadImageToS3({
      buffer: pngBytes(),
      mimeType: 'image/gif',
      prefix: 'settings/',
      entityKey: 'logo',
      allowedTypes: { 'image/gif': 'gif' },
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});

test('the declared-type allow-list still runs before the byte check', async () => {
  // Real GIF bytes honestly declared as image/gif, but on a static route that
  // does not allow gif — the allow-list must reject it on its own.
  await assert.rejects(
    uploadImageToS3({
      buffer: gifBytes(),
      mimeType: 'image/gif',
      prefix: 'services/',
      entityKey: 'svc',
    }),
    (err) => err.code === 'BAD_IMAGE_TYPE'
  );
});
