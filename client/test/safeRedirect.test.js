import test from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnTo } from '../src/lib/safeRedirect.js';

/* Mirrors server/test/safeRedirect.test.js. The property being pinned is not
   "the string looks local" but "a browser resolving it stays on our origin",
   so the last test runs the candidates through the real WHATWG URL parser
   rather than trusting the regex to mean what we think it means. */

const BASE = 'https://lightbuy.cloud';

test('ordinary in-app paths pass through untouched', () => {
  for (const path of [
    '/',
    '/en',
    '/services',
    '/en/services/logo-design',
    '/cart/checkout',
    '/services?sort=price&page=2',
    '/portfolio#gallery',
  ]) {
    assert.equal(safeReturnTo(path), path);
  }
});

test('protocol-relative and absolute URLs are refused', () => {
  for (const hostile of [
    '//evil.com',
    '///evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'evil.com',
    '',
  ]) {
    assert.equal(safeReturnTo(hostile), '/', `${hostile} must not survive`);
  }
});

test('a backslash after the leading slash is refused (the CVE-2025-68470 bypass)', () => {
  // Exactly the values the old startsWith('/') && !startsWith('//') check let
  // through: one leading slash, no second slash, still parses to evil.com.
  assert.equal(safeReturnTo('/\\evil.com'), '/');
  assert.equal(safeReturnTo('/\\\\evil.com'), '/');
  assert.equal(safeReturnTo('/\\/evil.com'), '/');
  assert.equal(safeReturnTo('\\/evil.com'), '/');
});

test('a backslash inside the path is fine — it never reaches the authority', () => {
  assert.equal(safeReturnTo('/services/a\\b'), '/services/a\\b');
});

test('tab/newline/CR cannot smuggle a second separator past the check', () => {
  assert.equal(safeReturnTo('/\t/evil.com'), '/');
  assert.equal(safeReturnTo('/\n/evil.com'), '/');
  assert.equal(safeReturnTo('/\r/evil.com'), '/');
  assert.equal(safeReturnTo('/\t\\evil.com'), '/');
});

test('a missing query parameter (null) falls back instead of becoming "null"', () => {
  // useSearchParams().get() returns null when absent — coercing would produce
  // the literal string 'null' and navigate to a 404.
  assert.equal(safeReturnTo(null), '/');
  assert.equal(safeReturnTo(undefined), '/');
  assert.equal(safeReturnTo(42), '/');
  assert.equal(safeReturnTo(['/a']), '/');
});

test('absurdly long values fall back', () => {
  assert.equal(safeReturnTo(`/${'a'.repeat(600)}`), '/');
});

test('anything accepted really does resolve to our own origin', () => {
  for (const candidate of [
    '/',
    '/services',
    '/en/cart',
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '\\\\evil.com',
    'https://evil.com',
    '///evil.com',
  ]) {
    const resolved = new URL(safeReturnTo(candidate), BASE);
    assert.equal(
      resolved.origin,
      BASE,
      `${JSON.stringify(candidate)} resolved off-origin to ${resolved.href}`
    );
  }
});
