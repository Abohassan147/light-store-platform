// The API request logger's redaction rules — the single most security-
// sensitive part of the Monitoring Center, because this is the code that
// decides what a request leaves behind in the database forever.
//
// Everything here is pure: no DB, no Express, no network. The persistence
// side (batched insert) is covered in monitoring.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizePreview,
  normalizeRoute,
  shouldPersist,
  SENSITIVE_KEY_RX,
  SUSPICIOUS_PATH_RX,
  isSensitiveKey,
  apiLogger,
  _clearScanTracker,
  _scanTrackerState,
} from '../middleware/apiLogger.js';

// ---------- sanitizePreview: what may NEVER be persisted ----------

test('sanitizePreview redacts password fields in every casing/variant', () => {
  const json = sanitizePreview({
    password: 'hunter2',
    currentPassword: 'old-secret',
    newPassword: 'new-secret',
    confirm_password: 'new-secret',
    email: 'user@example.com',
  });
  assert.ok(!json.includes('hunter2'));
  assert.ok(!json.includes('old-secret'));
  assert.ok(!json.includes('new-secret'));
  // Non-sensitive fields survive — a fully redacted log is useless
  assert.ok(json.includes('user@example.com'));
  assert.equal((json.match(/\[redacted\]/g) || []).length, 4);
});

test('sanitizePreview redacts tokens, cookies and authorization headers', () => {
  const json = sanitizePreview({
    token: 'eyJhbGciOi.SECRET.sig',
    accessToken: 'at-SECRET',
    refreshToken: 'rt-SECRET',
    authorization: 'Bearer SECRET',
    cookie: 'ls_user=SECRET',
    jwt: 'SECRET',
  });
  assert.ok(!json.includes('SECRET'), `leaked: ${json}`);
});

test('sanitizePreview redacts payment and API-secret shaped keys', () => {
  const json = sanitizePreview({
    stripeSecret: 'sk_live_LEAK',
    card: '4242424242424242',
    cardNumber: '4242424242424242',
    cvv: '123',
    cvc: '456',
    paymentMethod: 'pm_LEAK',
    apiKey: 'ak_LEAK',
    api_key: 'ak_LEAK2',
    secret: 'LEAK3',
    credentials: 'LEAK4',
  });
  assert.ok(!json.includes('LEAK'), `leaked: ${json}`);
  assert.ok(!json.includes('4242'), `leaked card: ${json}`);
  assert.ok(!json.includes('123'), `leaked cvv: ${json}`);
});

test('sanitizePreview redacts sensitive keys NESTED at any depth', () => {
  const json = sanitizePreview({
    user: { profile: { credentials: { password: 'DEEP-LEAK' } } },
    items: [{ payment: { card: 'ARRAY-LEAK' } }],
  });
  assert.ok(!json.includes('DEEP-LEAK'), `leaked nested: ${json}`);
  assert.ok(!json.includes('ARRAY-LEAK'), `leaked in array: ${json}`);
});

test('sanitizePreview truncates long strings, arrays and objects', () => {
  const long = sanitizePreview({ note: 'x'.repeat(5000) });
  assert.ok(long.length < 1000, `not truncated: ${long.length}`);
  assert.ok(long.includes('…'));

  const many = sanitizePreview({ items: Array.from({ length: 50 }, (_, i) => i) });
  assert.ok(many.includes('more]'), 'array should report the dropped tail');

  const wide = sanitizePreview(
    Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]))
  );
  assert.ok(wide.includes('[truncated]'));
});

test('sanitizePreview caps the total output length', () => {
  const body = Object.fromEntries(
    Array.from({ length: 25 }, (_, i) => [`field${i}`, 'y'.repeat(300)])
  );
  const json = sanitizePreview(body, 2000);
  assert.ok(json.length <= 2001, `over cap: ${json.length}`);
});

test('sanitizePreview refuses Buffers — the Stripe webhook raw body is never stored', () => {
  // This is the guarantee that signature verification cannot be disturbed and
  // that payment payloads never reach the log.
  assert.equal(sanitizePreview(Buffer.from('{"id":"evt_live"}')), '');
  assert.equal(sanitizePreview({ raw: Buffer.from('secret-bytes') }).includes('secret-bytes'), false);
});

test('sanitizePreview returns empty string for empty/absent bodies', () => {
  assert.equal(sanitizePreview(undefined), '');
  assert.equal(sanitizePreview(null), '');
  assert.equal(sanitizePreview({}), '');
  assert.equal(sanitizePreview([]), '');
  assert.equal(sanitizePreview('a string'), '');
});

test('sanitizePreview never throws on circular or exotic values', () => {
  const circular = { name: 'loop' };
  circular.self = circular;
  assert.doesNotThrow(() => sanitizePreview(circular));
  assert.doesNotThrow(() => sanitizePreview({ fn: () => {}, sym: Symbol('x'), un: undefined }));
});

/* Regression: the 2026-08-03 audit found real Discord OAuth authorization
   codes sitting in the production request log. `code` and `state` are
   credential material but cannot join the substring list without redacting
   statusCode/systemCode/countryCode, so they are matched as whole words. */
test('OAuth code and state are redacted as whole-word keys', () => {
  const json = sanitizePreview({
    code: 'f4eWNC2AdDowV2ERPqvv2VI0V6NRs8',
    state: '5194cbf2e714fa6399f3ddffb86c815f',
  });
  assert.ok(!json.includes('f4eWNC2AdDowV2ERPqvv2VI0V6NRs8'), `leaked code: ${json}`);
  assert.ok(!json.includes('5194cbf2e714fa6399f3ddffb86c815f'), `leaked state: ${json}`);
  assert.equal((json.match(/\[redacted\]/g) || []).length, 2);
});

test('whole-word redaction does not swallow ordinary *Code / *state fields', () => {
  // The reason `code` is not in the substring list: these must survive.
  const json = sanitizePreview({
    statusCode: 404,
    systemCode: 'ticket_closed',
    countryCode: 'SA',
    orderState: 'paid',
    estateId: 'abc',
  });
  assert.ok(json.includes('404'), 'statusCode must survive');
  assert.ok(json.includes('ticket_closed'), 'systemCode must survive');
  assert.ok(json.includes('SA'), 'countryCode must survive');
  assert.ok(json.includes('paid'), 'orderState must survive');
  assert.ok(!json.includes('[redacted]'), `over-redacted: ${json}`);
});

test('isSensitiveKey is case-insensitive for the whole-word set', () => {
  for (const key of ['code', 'CODE', 'Code', 'state', 'STATE']) {
    assert.ok(isSensitiveKey(key), `${key} must be treated as sensitive`);
  }
  for (const key of ['statusCode', 'systemCode', 'orderState', 'nodes']) {
    assert.ok(!isSensitiveKey(key), `${key} must NOT be redacted`);
  }
});

test('SENSITIVE_KEY_RX matches the documented property list', () => {
  const mustMatch = [
    'password', 'currentPassword', 'newPassword', 'token', 'accessToken',
    'refreshToken', 'authorization', 'cookie', 'secret', 'apiKey', 'stripe',
    'card', 'cvv', 'paymentMethod',
  ];
  for (const key of mustMatch) {
    assert.ok(SENSITIVE_KEY_RX.test(key), `${key} must be treated as sensitive`);
  }
  // …and does not swallow ordinary fields
  for (const key of ['email', 'orderNumber', 'quantity', 'title', 'status']) {
    assert.ok(!SENSITIVE_KEY_RX.test(key), `${key} must NOT be redacted`);
  }
});

// ---------- normalizeRoute: grouping key for charts ----------

test('normalizeRoute collapses ids, order numbers and hex tokens', () => {
  assert.equal(normalizeRoute('/api/orders/507f1f77bcf86cd799439011'), '/api/orders/:id');
  assert.equal(normalizeRoute('/api/orders/LS-2026-000123'), '/api/orders/:orderNumber');
  assert.equal(normalizeRoute('/api/services/12/reviews'), '/api/services/:n/reviews');
  assert.equal(normalizeRoute(`/api/verify/${'a1'.repeat(20)}`), '/api/verify/:token');
});

test('normalizeRoute drops the query string and caps the length', () => {
  assert.equal(normalizeRoute('/api/services?q=secret&page=2'), '/api/services');
  assert.ok(normalizeRoute(`/api/${'x'.repeat(500)}`).length <= 120);
});

test('normalizeRoute leaves ordinary routes untouched', () => {
  assert.equal(normalizeRoute('/api/admin/monitoring/overview'), '/api/admin/monitoring/overview');
});

// ---------- sampling ----------

test('shouldPersist always keeps failures, whatever the sample rate', () => {
  for (const status of [400, 401, 403, 404, 429, 500, 502]) {
    assert.equal(shouldPersist(status, 0, () => 0.99), true, `status ${status} must be kept`);
  }
});

test('shouldPersist samples successful requests by the configured rate', () => {
  assert.equal(shouldPersist(200, 1, () => 0.99), true);
  assert.equal(shouldPersist(200, 0, () => 0.0), false);
  assert.equal(shouldPersist(200, 0.5, () => 0.2), true);
  assert.equal(shouldPersist(200, 0.5, () => 0.8), false);
  assert.equal(shouldPersist(301, 0, () => 0.1), false);
});

// ---------- scanner detection ----------

test('SUSPICIOUS_PATH_RX flags secret-file and scanner probes', () => {
  const probes = [
    '/.env', '/api/../.env', '/.git/config', '/.ssh/id_rsa', '/.aws/credentials',
    '/wp-admin/install.php', '/wp-login.php', '/phpmyadmin/index.php',
    '/index.php', '/admin.aspx', '/etc/passwd', '/.htaccess', '/backup.sql',
  ];
  for (const path of probes) {
    assert.ok(SUSPICIOUS_PATH_RX.test(path), `${path} should be flagged`);
  }
});

test('SUSPICIOUS_PATH_RX does not flag legitimate store paths', () => {
  const normal = [
    '/api/orders', '/api/services/my-service', '/services', '/en/cart',
    '/api/admin/monitoring/overview', '/assets/index-abc123.js',
  ];
  for (const path of normal) {
    assert.ok(!SUSPICIOUS_PATH_RX.test(path), `${path} must not be flagged`);
  }
});

// ---------- the middleware must never break a request ----------

function fakeReqRes(path = '/api/orders', overrides = {}) {
  const listeners = {};
  const req = {
    method: 'GET',
    path,
    originalUrl: path,
    headers: {},
    query: {},
    body: {},
    ip: '1.2.3.4',
    ...overrides,
  };
  const res = {
    statusCode: 200,
    locals: {},
    setHeader() {},
    getHeader: () => 0,
    on(event, handler) {
      listeners[event] = handler;
    },
    emitFinish() {
      listeners.finish?.();
    },
  };
  return { req, res };
}

test('apiLogger always calls next(), and assigns a request id', () => {
  const { req, res } = fakeReqRes();
  let called = false;
  apiLogger()(req, res, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.ok(req.requestId && req.requestId.length >= 8);
});

test('apiLogger never adopts a client-supplied X-Request-Id', () => {
  // The id keys every investigation (Requests tab + audit log), so it must not
  // be something the caller can choose — a well-formed inbound value used to be
  // trusted, which allowed both collisions and deliberate poisoning.
  const wellFormed = fakeReqRes('/api/orders', {
    headers: { 'x-request-id': 'abc-123_DEF456' },
  });
  apiLogger()(wellFormed.req, wellFormed.res, () => {});
  assert.notEqual(wellFormed.req.requestId, 'abc-123_DEF456');
  assert.ok(wellFormed.req.requestId.length >= 8);

  const malformed = fakeReqRes('/api/orders', {
    headers: { 'x-request-id': 'a b\n<script>' },
  });
  apiLogger()(malformed.req, malformed.res, () => {});
  assert.notEqual(malformed.req.requestId, 'a b\n<script>');
});

test('two requests sending the SAME inbound id still get distinct ids', () => {
  const headers = { 'x-request-id': 'collide-me-0000' };
  const a = fakeReqRes('/api/orders', { headers });
  const b = fakeReqRes('/api/orders', { headers });
  apiLogger()(a.req, a.res, () => {});
  apiLogger()(b.req, b.res, () => {});
  assert.notEqual(a.req.requestId, b.req.requestId);
});

// ---------- scan tracker: bounded, but not amnesiac ----------

// Drives one 404 through the middleware for a given IP. Counts stay under
// SCAN_THRESHOLD (20) on purpose so recordSecurityEvent never fires and these
// remain pure — no DB, exactly like the rest of this file.
function hit404(ip) {
  const { req, res } = fakeReqRes('/api/nope', { ip });
  apiLogger()(req, res, () => {});
  res.statusCode = 404;
  res.emitFinish();
}

test('the 404 scan tracker stays bounded under a flood of distinct IPs', () => {
  _clearScanTracker();
  for (let i = 0; i < 1500; i += 1) hit404(`10.1.${(i >> 8) & 255}.${i & 255}`);
  const { size, max } = _scanTrackerState();
  assert.ok(size <= max, `tracker grew to ${size}, above its ${max} ceiling`);
});

test('a distributed 404 flood cannot erase a near-threshold counter', () => {
  // The regression this guards: the tracker used to call .clear() at the cap,
  // so 404s from ~1000 addresses wiped every in-progress counter — a scanner
  // could reset the evidence against itself with the very traffic being
  // detected. Strong evidence must now outlive weak evidence.
  _clearScanTracker();
  const victim = '9.9.9.9';
  for (let i = 0; i < 18; i += 1) hit404(victim);
  assert.equal(_scanTrackerState(victim).count, 18);

  for (let i = 0; i < 1500; i += 1) hit404(`10.2.${(i >> 8) & 255}.${i & 255}`);

  const state = _scanTrackerState(victim);
  assert.ok(state.size <= state.max);
  assert.equal(state.tracked, true, 'the near-threshold counter was evicted');
  assert.equal(state.count, 18, 'the near-threshold counter lost its progress');
});

test('a single IP keeps accumulating across the flood and still reaches threshold', () => {
  _clearScanTracker();
  const scanner = '8.8.8.8';
  for (let i = 0; i < 10; i += 1) hit404(scanner);
  for (let i = 0; i < 1200; i += 1) hit404(`10.3.${(i >> 8) & 255}.${i & 255}`);
  for (let i = 0; i < 9; i += 1) hit404(scanner);
  // 19 of the 20 needed — one short, so no security event is recorded here,
  // but the count proves nothing was lost to eviction along the way.
  assert.equal(_scanTrackerState(scanner).count, 19);
});

test('apiLogger survives a hostile request object without breaking the chain', () => {
  // Nothing about a weird request may turn into a 500 for the customer.
  const res = {
    statusCode: 200,
    locals: {},
    setHeader() {
      throw new Error('header write failed');
    },
    getHeader: () => 0,
    on() {},
  };
  let called = false;
  assert.doesNotThrow(() =>
    apiLogger()({ method: 'GET', path: '/api/x', headers: {} }, res, () => {
      called = true;
    })
  );
  assert.equal(called, true, 'next() must run even when logging setup throws');
});

test('apiLogger res.finish hook never throws, even with a broken response', () => {
  const { req, res } = fakeReqRes('/api/orders');
  apiLogger()(req, res, () => {});
  res.getHeader = () => {
    throw new Error('boom');
  };
  assert.doesNotThrow(() => res.emitFinish());
});

/* Defence in depth for the OAuth leak: even if a credential-shaped key slips
   past the redaction list, /api/auth/* stores no preview at all. Drives the
   real middleware and inspects the document it would persist. */
test('apiLogger stores NO query/body preview for /api/auth/* routes', async () => {
  const { flushApiLogQueue } = await import('../middleware/apiLogger.js');
  const captured = [];
  const { req, res } = fakeReqRes('/api/auth/discord/callback', {
    query: { code: 'REAL-OAUTH-CODE', state: 'csrf-nonce-value' },
    body: { anything: 'here' },
  });
  // Intercept the batched write without touching MongoDB
  const ApiRequestLog = (await import('../models/ApiRequestLog.js')).default;
  const mongoose = (await import('mongoose')).default;
  const originalInsert = ApiRequestLog.insertMany;
  ApiRequestLog.insertMany = async (docs) => {
    captured.push(...docs);
    return docs;
  };
  // The flusher drops the batch when Mongo is down (by design), so the write
  // path has to be told the connection is live for this pure unit test.
  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
  try {
    apiLogger()(req, res, () => {});
    res.emitFinish();
    await flushApiLogQueue();
  } finally {
    ApiRequestLog.insertMany = originalInsert;
    delete mongoose.connection.readyState;
  }

  const row = captured.find((d) => d.route === '/api/auth/discord/callback');
  assert.ok(row, 'the request should still be logged');
  assert.equal(row.queryPreview, '', 'no query preview on an auth route');
  assert.equal(row.bodyPreview, '', 'no body preview on an auth route');
  const blob = JSON.stringify(row);
  assert.ok(!blob.includes('REAL-OAUTH-CODE'), `leaked code: ${blob}`);
  assert.ok(!blob.includes('csrf-nonce-value'), `leaked state: ${blob}`);
  // …while the diagnostic fields an investigation actually needs survive
  assert.equal(row.method, 'GET');
  assert.equal(row.statusCode, 200);
});

test('apiLogger skips non-API paths and the health check (no finish hook)', () => {
  for (const path of ['/', '/services', '/assets/app.js', '/api/health']) {
    const { req, res } = fakeReqRes(path);
    let hooked = false;
    res.on = () => {
      hooked = true;
    };
    apiLogger()(req, res, () => {});
    assert.equal(hooked, false, `${path} must not be persisted`);
    // …but it still gets a request id for correlation
    assert.ok(req.requestId);
  }
});
