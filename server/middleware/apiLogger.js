import crypto from 'crypto';
import mongoose from 'mongoose';
import ApiRequestLog from '../models/ApiRequestLog.js';
import { recordSecurityEvent } from '../lib/securityEvents.js';
import {
  API_LOGGING_ENABLED,
  API_LOG_SUCCESS_SAMPLE_RATE,
  apiLogExpiry,
} from '../lib/monitoringConfig.js';

// API request logging for the Monitoring Center.
//
// Design constraints, in order:
//  1. NEVER break or delay a request. Everything here is wrapped, the
//     persistence is a batched fire-and-forget insertMany, and a total
//     logging failure degrades to "no logs", not "no API".
//  2. NEVER capture secrets. Only a sanitized, truncated preview of the query
//     and JSON body is stored; headers/cookies are never read for storage;
//     the Stripe webhook body is a raw Buffer and is skipped entirely, so
//     signature verification cannot be disturbed and payment payloads are
//     never persisted.
//  3. Stay cheap. Successful 2xx/3xx traffic can be sampled
//     (API_LOG_SUCCESS_SAMPLE_RATE); failures and 429s are always kept.
//
// IP note: server.js sets trust proxy = 1 (nginx), so req.ip is already the
// forwarded client address in production — this middleware reads req.ip and
// deliberately does NOT parse X-Forwarded-For itself.

// ---- pure helpers (exported for unit tests) ----

// Keys whose values must never be persisted, matched case-insensitively as
// substrings so nested variants (currentPassword, stripeToken, cardNumber,
// x-api-key…) are covered without an ever-growing literal list.
export const SENSITIVE_KEY_RX =
  /password|token|secret|authorization|auth[-_]?header|cookie|api[-_]?key|jwt|credential|stripe|card|cvv|cvc|payment[-_]?method|iban|ssn/i;

/* Keys that are secret only as a WHOLE word, so they cannot join the
   substring list above without collateral damage: `code` would swallow
   statusCode/systemCode/countryCode and `state` would swallow every
   *state* field in the app.

   Both are OAuth credential material — `code` is the authorization code
   exchanged for an access token, `state` is the CSRF nonce protecting the
   round trip. They reach the server as query parameters on the provider
   callbacks, where the substring list did not catch them: real Discord codes
   were found sitting in the production request log during the 2026-08-03
   audit. The callbacks are additionally skipped wholesale below; this set is
   the defence in depth for any other route that ever takes one. */
export const EXACT_SENSITIVE_KEYS = new Set(['code', 'state']);

export const isSensitiveKey = (key) =>
  SENSITIVE_KEY_RX.test(key) || EXACT_SENSITIVE_KEYS.has(String(key).toLowerCase());

const MAX_STRING_PREVIEW = 200;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 10;
const MAX_OBJECT_KEYS = 30;

function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth >= MAX_DEPTH) return '[deep]';
  if (typeof value === 'string') {
    return value.length > MAX_STRING_PREVIEW ? `${value.slice(0, MAX_STRING_PREVIEW)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Buffer.isBuffer(value)) return `[buffer ${value.length}b]`;
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((v) => sanitizeValue(v, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) items.push(`[+${value.length - MAX_ARRAY_ITEMS} more]`);
    return items;
  }
  if (typeof value === 'object') {
    const out = {};
    let count = 0;
    for (const [key, v] of Object.entries(value)) {
      if (count >= MAX_OBJECT_KEYS) {
        out['…'] = '[truncated]';
        break;
      }
      out[key] = isSensitiveKey(key) ? '[redacted]' : sanitizeValue(v, depth + 1);
      count += 1;
    }
    return out;
  }
  return String(value).slice(0, MAX_STRING_PREVIEW);
}

// JSON preview of a query/body object with sensitive keys redacted and a hard
// size cap. Returns '' for anything that isn't a plain parsed object — raw
// Buffers (Stripe webhook), multipart streams and exotic bodies are skipped.
export function sanitizePreview(value, maxLength = 2000) {
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return '';
  if (Array.isArray(value) && value.length === 0) return '';
  if (!Array.isArray(value) && Object.keys(value).length === 0) return '';
  try {
    const json = JSON.stringify(sanitizeValue(value));
    return json.length > maxLength ? `${json.slice(0, maxLength)}…` : json;
  } catch {
    return '';
  }
}

// Collapses volatile path segments so charts can group by endpoint instead of
// by document: ObjectIds, order numbers, bare numbers and long hex tokens.
export function normalizeRoute(path) {
  const p = String(path || '').split('?')[0].slice(0, 200);
  return p
    .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
    .replace(/\/ls-\d{4}-\d+(?=\/|$)/gi, '/:orderNumber')
    .replace(/\/[0-9a-f]{32,}(?=\/|$)/gi, '/:token')
    .replace(/\/\d+(?=\/|$)/g, '/:n')
    .slice(0, 120);
}

// Persist decision: failures and rate-limit hits always, successes sampled.
export function shouldPersist(statusCode, sampleRate = API_LOG_SUCCESS_SAMPLE_RATE, rand = Math.random) {
  if (statusCode >= 400) return true;
  if (sampleRate >= 1) return true;
  if (sampleRate <= 0) return false;
  return rand() < sampleRate;
}

// Probe paths that only scanners request. Matched against EVERY request
// (including non-API paths served by the SEO handler) — these become
// security events even when the response is a plain 404.
export const SUSPICIOUS_PATH_RX =
  /\.env|\.git(\/|$)|\.ssh|\.aws|wp-(admin|login|content)|phpmyadmin|\.php(\?|$)|\.aspx?(\?|$)|etc\/passwd|\.htaccess|config\.json$|backup\.(zip|sql|tar)/i;

// ---- batched writer ----

const queue = [];
const FLUSH_INTERVAL_MS = 2000;
const FLUSH_BATCH = 200;
let flushTimer = null;

export async function flushApiLogQueue() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!queue.length) return;
  const batch = queue.splice(0, queue.length);
  // Mongo down → drop this batch rather than let Mongoose buffer it. Logs are
  // the one thing that must yield during an outage; the alternative is a
  // growing buffer of writes competing with real traffic when Mongo returns.
  if (mongoose.connection.readyState !== 1) return;
  try {
    await ApiRequestLog.insertMany(batch, { ordered: false });
  } catch (err) {
    // Dropped logs are acceptable; a crashed request pipeline is not.
    console.warn('[api-logger] flush failed:', err?.message);
  }
}

function enqueue(doc) {
  queue.push(doc);
  if (queue.length >= FLUSH_BATCH) {
    flushApiLogQueue();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(flushApiLogQueue, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

// ---- repeated-404 scan detection ----

const SCAN_WINDOW_MS = 10 * 60 * 1000;
const SCAN_THRESHOLD = 20;
const SCAN_TRACKER_MAX = 1000;
const notFoundByIp = new Map(); // ip → { windowStart, count, reported }

export function _clearScanTracker() {
  notFoundByIp.clear();
}

// Test probe for the memory bound and for what survived an eviction. The
// ceiling is part of the contract here, the same way it is for the
// session-guard caches.
export function _scanTrackerState(ip = '') {
  const entry = ip ? notFoundByIp.get(ip) : null;
  return {
    size: notFoundByIp.size,
    max: SCAN_TRACKER_MAX,
    count: entry?.count ?? 0,
    tracked: Boolean(entry),
  };
}

/* Bound the map WITHOUT handing the scanner a reset button.

   This used to be `if (notFoundByIp.size > 1000) notFoundByIp.clear()`, which
   made the detector trivially defeatable by the exact traffic it exists to
   catch: 404s from ~1000 distinct addresses wiped every in-progress counter,
   including the ones sitting at 19 of the 20 needed to fire. A distributed
   scan therefore reset the evidence against itself, and a slow scanner from a
   single IP could be erased by unrelated noise.

   So evict by how much a counter is still worth, cheapest first:
     1. windows that already lapsed — the next hit rebuilds them anyway;
     2. entries that already reported — they are latched and cannot fire again;
     3. the lowest counts — a spray of count=1 entries is exactly what a
        distributed scan looks like, while a count of 19 is the evidence we
        most want to keep.
   Only runs on the rare "grew past the cap" path, so the common case stays a
   single Map.get + Map.set. */
function pruneScanTracker(now, target) {
  if (notFoundByIp.size <= target) return;
  for (const [ip, entry] of notFoundByIp) {
    if (now - entry.windowStart > SCAN_WINDOW_MS) notFoundByIp.delete(ip);
  }
  if (notFoundByIp.size <= target) return;
  for (const [ip, entry] of notFoundByIp) {
    if (entry.reported) notFoundByIp.delete(ip);
    if (notFoundByIp.size <= target) return;
  }
  // Still over: genuinely more than the cap in live, unreported windows. Drop
  // the weakest evidence — never the whole map. The sort is the expensive step
  // and this runs inside a res 'finish' handler, so it frees a batch down to
  // 90% rather than one entry, amortizing the cost over the next ~100 inserts.
  const batchTarget = Math.min(target, Math.floor(SCAN_TRACKER_MAX * 0.9));
  const weakestFirst = [...notFoundByIp.entries()].sort(
    (a, b) => a[1].count - b[1].count || a[1].windowStart - b[1].windowStart
  );
  for (const [ip] of weakestFirst) {
    if (notFoundByIp.size <= batchTarget) return;
    notFoundByIp.delete(ip);
  }
}

function track404(ip, route, requestId) {
  if (!ip) return;
  const now = Date.now();
  let entry = notFoundByIp.get(ip);
  if (!entry || now - entry.windowStart > SCAN_WINDOW_MS) {
    entry = { windowStart: now, count: 0, reported: false };
    // Make room BEFORE inserting: pruned after, the brand-new count=0 entry
    // would always be the weakest candidate and evict itself on arrival.
    pruneScanTracker(now, SCAN_TRACKER_MAX - 1);
    notFoundByIp.set(ip, entry);
  }
  entry.count += 1;
  if (entry.count >= SCAN_THRESHOLD && !entry.reported) {
    entry.reported = true;
    recordSecurityEvent({
      type: 'repeated_404_scan',
      severity: 'medium',
      ip,
      route,
      requestId,
      description: `نمط فحص مسارات: ${entry.count} استجابة 404 لنفس العنوان خلال 10 دقائق`,
    }).catch(() => {});
  }
}

// ---- the middleware ----

export function apiLogger() {
  return function apiLoggerMiddleware(req, res, next) {
    try {
      /* Request id: ALWAYS ours. Exposed on the response so a customer report
         can be matched to its log row.

         This used to reuse a well-formed inbound X-Request-Id so nginx could
         inject one — but nginx here never sets the header (it is not in the
         deploy config), so in practice the only thing that ever supplied it
         was the client. That let any caller pick its own id: reuse one value
         across thousands of requests and the id stops identifying a request,
         or copy an id seen elsewhere and two unrelated callers collide in the
         log. The Requests tab and the audit log both key investigations on
         this field, so a forgeable value is a way to poison an investigation.

         Generating unconditionally costs nothing and makes the id trustworthy.
         If a trusted proxy ever needs to supply one, it must arrive on a
         header nginx is configured to OVERWRITE — reading it back from a
         client-settable name is what made this untrustworthy. */
      req.requestId = crypto.randomUUID();
      res.setHeader('X-Request-Id', req.requestId);

      const startedAt = process.hrtime.bigint();
      const path = String(req.path || req.originalUrl || '');

      if (SUSPICIOUS_PATH_RX.test(path)) {
        recordSecurityEvent({
          type: 'sensitive_path_probe',
          severity: 'medium',
          ip: req.ip || '',
          route: `${req.method} ${path}`.slice(0, 200),
          requestId: req.requestId,
          description: 'محاولة وصول لملف/مسار حساس (فحص آلي محتمل)',
        }).catch(() => {});
      }

      // Only API traffic is persisted — page/asset requests belong to nginx's
      // access log, and the health check would drown everything.
      const isApi = path.startsWith('/api/');
      if (!API_LOGGING_ENABLED || !isApi || path === '/api/health') return next();

      res.on('finish', () => {
        try {
          const statusCode = res.statusCode || 0;
          if (statusCode === 404) track404(req.ip || '', normalizeRoute(path), req.requestId);
          if (!shouldPersist(statusCode)) return;

          const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
          const err = res.locals?.monitorError || null;
          const source = path.startsWith('/api/admin')
            ? 'admin'
            : path === '/api/payments/stripe/webhook'
              ? 'webhook'
              : 'store';

          /* Auth routes carry credential material in BOTH the query (the
             OAuth `code` + `state` on the provider callbacks) and the body,
             and none of it has any diagnostic value: method, route, status
             and duration already say everything an investigation needs about
             a login. Dropping both previews at the source is stronger than
             relying on key matching, which is exactly what missed the OAuth
             codes found in production on 2026-08-03. */
          const isAuthRoute = path.startsWith('/api/auth/');

          enqueue({
            requestId: req.requestId,
            timestamp: new Date(),
            method: req.method,
            route: normalizeRoute(path),
            path: path.slice(0, 200),
            statusCode,
            durationMs: Math.round(durationMs * 10) / 10,
            // Set by requireUser / requireAdmin when the route used them —
            // reading them at finish time costs nothing extra.
            userId: req.userId || req.adminUserId || null,
            adminId: req.adminId || null,
            ip: String(req.ip || '').slice(0, 64),
            userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
            referrer: String(req.headers.referer || '').slice(0, 200),
            queryPreview: isAuthRoute ? '' : sanitizePreview(req.query, 500),
            // req.body is whatever express.json parsed by finish time; the
            // Stripe webhook's raw Buffer is rejected inside sanitizePreview.
            bodyPreview:
              source === 'webhook' || isAuthRoute ? '' : sanitizePreview(req.body, 2000),
            responseSize: Number(res.getHeader('content-length')) || 0,
            errorName: err?.name ? String(err.name).slice(0, 100) : '',
            errorMessage: err?.message ? String(err.message).slice(0, 300) : '',
            rateLimited: statusCode === 429,
            source,
            expiresAt: apiLogExpiry(statusCode),
          });
        } catch (finishErr) {
          console.warn('[api-logger] finish hook failed:', finishErr?.message);
        }
      });
    } catch (err) {
      console.warn('[api-logger] failed:', err?.message);
    }
    next();
  };
}
