import test from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnTo } from '../lib/safeRedirect.js';

/* The property that actually matters is not "the string looks local" but
   "a browser resolving it stays on our origin". Node ships the same WHATWG
   URL parser browsers use, so the last test checks the real thing rather than
   trusting the regex to mean what we think it means. */

const BASE = 'https://lightbuy.cloud';

test('ordinary in-app paths pass through untouched', () => {
  for (const path of [
    '/',
    '/en',
    '/services',
    '/services/logo-design',
    '/en/cart/checkout',
    '/account/orders/507f1f77bcf86cd799439011',
    '/services?sort=price&page=2',
    '/portfolio#gallery',
    '/services/%D8%AE%D8%AF%D9%85%D8%A9', // percent-encoded Arabic slug
  ]) {
    assert.equal(safeReturnTo(path), path);
  }
});

test('protocol-relative and absolute URLs are refused', () => {
  for (const hostile of [
    '//evil.com',
    '///evil.com',
    'https://evil.com',
    'http://evil.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'evil.com',
    '',
  ]) {
    assert.equal(safeReturnTo(hostile), '/', `${hostile} must not survive`);
  }
});

test('a backslash after the leading slash is refused (the CVE-2025-68470 bypass)', () => {
  // These are the ones that passed the old startsWith('/') && !startsWith('//')
  // rule: a single leading slash, no second slash, yet a URL parser reads the
  // backslash as a separator and lands on evil.com.
  assert.equal(safeReturnTo('/\\evil.com'), '/');
  assert.equal(safeReturnTo('/\\\\evil.com'), '/');
  assert.equal(safeReturnTo('/\\/evil.com'), '/');
  assert.equal(safeReturnTo('\\/evil.com'), '/');
  assert.equal(safeReturnTo('\\\\evil.com'), '/');
});

test('a backslash INSIDE the path is fine — it never reaches the authority', () => {
  assert.equal(safeReturnTo('/services/a\\b'), '/services/a\\b');
});

test('tab/newline/CR cannot smuggle a second separator past the check', () => {
  // Browsers delete these before parsing, so "/\t/evil.com" is validated as
  // one string and navigated as another unless we strip first.
  assert.equal(safeReturnTo('/\t/evil.com'), '/');
  assert.equal(safeReturnTo('/\n/evil.com'), '/');
  assert.equal(safeReturnTo('/\r/evil.com'), '/');
  assert.equal(safeReturnTo('/\t\\evil.com'), '/');
  assert.equal(safeReturnTo('\t//evil.com'), '/');
});

test('other control characters are refused outright', () => {
  assert.equal(safeReturnTo(`/services${String.fromCharCode(0)}`), '/');
  assert.equal(safeReturnTo(`/services${String.fromCharCode(127)}`), '/');
});

test('non-strings, nullish input and absurd lengths fall back', () => {
  assert.equal(safeReturnTo(undefined), '/');
  assert.equal(safeReturnTo(null), '/');
  assert.equal(safeReturnTo(42), '/');
  assert.equal(safeReturnTo({}), '/');
  assert.equal(safeReturnTo(['/a']), '/');
  assert.equal(safeReturnTo(`/${'a'.repeat(600)}`), '/');
});

test('the caller can choose its own fallback', () => {
  assert.equal(safeReturnTo('//evil.com', '/account'), '/account');
  assert.equal(safeReturnTo('/cart', '/account'), '/cart');
});

test('anything accepted really does resolve to our own origin', () => {
  // The end-to-end property, checked with the parser browsers actually use.
  const candidates = [
    '/',
    '/services',
    '/en/cart',
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '\\\\evil.com',
    'https://evil.com',
    '///evil.com',
    '/\\\t/evil.com',
  ];
  for (const candidate of candidates) {
    const resolved = new URL(safeReturnTo(candidate), BASE);
    assert.equal(
      resolved.origin,
      BASE,
      `${JSON.stringify(candidate)} resolved off-origin to ${resolved.href}`
    );
  }
});
