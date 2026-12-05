import test from 'node:test';
import assert from 'node:assert/strict';
import { readImageSize } from '../lib/media.js';

/* Minimal, header-only fixtures — readImageSize only ever parses headers. */

function pngHeader(width, height) {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function jpegHeader(width, height, { marker = 0xc0, withExtraSegment = true } = {}) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (withExtraSegment) {
    // A JFIF APP0 segment must be skipped before the SOF frame is reached
    const app0 = Buffer.alloc(4 + 14);
    app0.writeUInt16BE(0xffe0, 0);
    app0.writeUInt16BE(16, 2);
    parts.push(app0);
  }
  const sof = Buffer.alloc(11);
  sof.writeUInt16BE(0xff00 | marker, 0);
  sof.writeUInt16BE(8, 2); // segment length
  sof.writeUInt8(8, 4); // sample precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  parts.push(sof);
  return Buffer.concat(parts);
}

function webpVp8x(width, height) {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'ascii');
  b.write('WEBP', 8, 'ascii');
  b.write('VP8X', 12, 'ascii');
  b.writeUIntLE(width - 1, 24, 3);
  b.writeUIntLE(height - 1, 27, 3);
  return b;
}

test('PNG dimensions come from the IHDR chunk', () => {
  assert.deepEqual(readImageSize(pngHeader(1671, 939), 'image/png'), {
    width: 1671,
    height: 939,
  });
  assert.deepEqual(readImageSize(pngHeader(2172, 724), 'image/png'), {
    width: 2172,
    height: 724,
  });
});

test('JPEG dimensions are found by scanning past other segments', () => {
  assert.deepEqual(readImageSize(jpegHeader(1600, 450), 'image/jpeg'), {
    width: 1600,
    height: 450,
  });
  // Progressive JPEG (SOF2) is handled the same way
  assert.deepEqual(readImageSize(jpegHeader(800, 600, { marker: 0xc2 }), 'image/jpeg'), {
    width: 800,
    height: 600,
  });
});

test('JPEG tables that share the SOF marker range are not mistaken for a frame', () => {
  // 0xC4 is DHT (Huffman table), never a frame header
  assert.equal(readImageSize(jpegHeader(10, 10, { marker: 0xc4 }), 'image/jpeg'), null);
});

test('WebP (VP8X) stores its canvas size minus one', () => {
  assert.deepEqual(readImageSize(webpVp8x(1920, 600), 'image/webp'), {
    width: 1920,
    height: 600,
  });
});

test('unreadable or truncated input returns null instead of throwing', () => {
  assert.equal(readImageSize(Buffer.alloc(4), 'image/png'), null);
  assert.equal(readImageSize(Buffer.from('not an image'), 'image/jpeg'), null);
  assert.equal(readImageSize(pngHeader(10, 10), 'image/gif'), null);
  assert.equal(readImageSize(null, 'image/png'), null);
  assert.equal(readImageSize(Buffer.alloc(40), 'image/webp'), null);
});
