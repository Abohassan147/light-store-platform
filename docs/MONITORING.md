# Monitoring & Control Center — مركز المراقبة والتحكم

Internal operations guide for the admin monitoring section (`/admin/monitoring`).

Before this feature every "log" in the project was an ephemeral Discord embed:
nothing was queryable, nothing survived the channel's 8-messages-per-5-minutes
volume cap, and a stolen 7-day JWT could not be invalidated at all. This
section adds the persistent, queryable half. **Discord keeps its real-time
alerting job unchanged** — the database is now the authoritative record and is
always written first, before the Discord budget gate can drop a message.

---

## 1. What is logged

### API request log (`ApiRequestLog`)

Written by `server/middleware/apiLogger.js` for every `/api/*` request, from a
`res.on('finish')` hook — never in the request path itself.

| Field | Notes |
|---|---|
| `requestId` | **Always generated server-side** (UUID v4), never taken from the inbound `X-Request-Id`. Echoed back in the response header. An inbound header used to be reused when it looked well-formed, but nginx does not set one here, so in practice the only supplier was the client — which let a caller reuse one id across thousands of requests, or collide with another caller's id, and poison an investigation. If a trusted proxy ever needs to supply one it must arrive on a header nginx **overwrites**. |
| `timestamp`, `method`, `route`, `path` | `route` is the **normalized** path (`/api/orders/:id`) so charts group by endpoint. `path` never includes the query string. |
| `statusCode`, `durationMs`, `responseSize` | |
| `userId`, `adminId` | Whoever the route authenticated, when it did. |
| `ip`, `userAgent`, `referrer` | See §7 for how the IP is derived. |
| `queryPreview`, `bodyPreview` | **Sanitized and truncated** — see below. |
| `errorName`, `errorMessage` | Sanitized via `sanitizeError` (no stack traces, no absolute paths). |
| `rateLimited`, `source` | `source` is `store` / `admin` / `webhook`. |
| `expiresAt` | Per-document TTL anchor (§3). |

**Not logged at all:** `/api/health`, every non-`/api/` path (pages and static
assets — that is nginx's access log), and the request body of the Stripe
webhook.

### Security events (`SecurityEvent`)

Written by `server/lib/securityEvents.js`. Identical events from the same IP on
the same route inside a 5-minute window fold into one row with an `occurrences`
counter rather than inserting thousands of documents during a scan.

Types currently emitted: `failed_admin_login`, `suspended_user_attempt`,
`blocked_user_attempt`, `rate_limited`, `unauthorized_admin_access`,
`sensitive_path_probe` (`.env`, `.git`, `wp-admin`, …), `repeated_404_scan`
(20+ 404s from one IP in 10 minutes), `stripe_signature_invalid`,
`server_error`, `account_status_changed`, `role_changed`, `sessions_revoked`.

Severity: `info` < `low` < `medium` < `high` < `critical`.

### Admin audit log (`AdminAuditLog`)

Written by `server/lib/adminAudit.js` — the same single choke point that
already fed the Discord admin channel, so **every existing audited action
across the whole panel** (services, categories, coupons, orders, settings,
policies, homepage ads) now also lands in the database, not just the new
monitoring actions.

Records actor, target, reason, allow-listed before/after diff, request id, IP
and user agent.

### Sessions (`UserSession`)

One row per login. Stores `sha256(sid)` — **never the raw session id and never
the JWT**. See §5.

---

## 2. What is NEVER logged

The redaction list lives in `SENSITIVE_KEY_RX` (`server/middleware/apiLogger.js`)
and is matched case-insensitively as a **substring**, so nested and prefixed
variants are covered without maintaining an exhaustive literal list:

```
password · currentPassword · newPassword · token · accessToken · refreshToken
authorization · cookie · secret · apiKey · jwt · credential · stripe · card
cvv · cvc · paymentMethod · iban · ssn
```

Any matching key — at any nesting depth, inside arrays too — is replaced with
`[redacted]` before the preview is serialized.

`code` and `state` are additionally redacted as **whole words**. They are OAuth
credential material (the authorization code and the CSRF nonce) but cannot join
the substring list above without swallowing `statusCode`, `systemCode`,
`countryCode` and every `*state*` field in the app.

Also never captured:

- **Anything on `/api/auth/*`.** Neither the query nor the body preview is
  stored for the login routes. Method, route, status and duration already
  answer every question an investigation has about a login, and the provider
  callbacks carry the OAuth `code`/`state` in the query string. (Before
  2026-08-03 they were stored: real Discord codes were found in the production
  log during a self-audit and purged. The codes were single-use and already
  spent, but `state` is the flow's CSRF protection.)
- **Raw request headers and cookies.** The logger reads only `user-agent` and
  `referer`. `Authorization` and `Cookie` are never read for storage, and
  `x-request-id` is no longer read at all — see `requestId` above.
- **The Stripe webhook body.** It arrives as a raw `Buffer` (required for
  signature verification); `sanitizePreview` rejects Buffers outright, and the
  webhook source is additionally hard-coded to an empty body preview. The
  logger only observes `res.on('finish')` and never touches `req.body`, so
  signature verification cannot be disturbed.
- **Uploaded file contents** (multipart bodies are not plain objects → skipped).
- **Password hashes, JWTs, refresh tokens, environment variables, Discord bot
  tokens, AWS credentials, Stripe secrets.** None are read by this code, and
  the system-health endpoint returns numbers only — no paths, no config values.
- **Stack traces.** `sanitizeError` strips absolute paths and caps at 300 chars.

Size limits: strings 200 chars, arrays 10 items, objects 30 keys, depth 4,
whole body preview 2000 chars, query preview 500 chars.

---

## 3. Retention

| Collection | Default | Env variable | Mechanism |
|---|---|---|---|
| API request logs (2xx/3xx) | 30 days | `API_LOG_RETENTION_DAYS` | `expiresAt` TTL index |
| API request logs (4xx/5xx) | 90 days | `SECURITY_LOG_RETENTION_DAYS` | same index, longer stamp |
| Security events | 90 days | `SECURITY_LOG_RETENTION_DAYS` | `expiresAt` TTL index |
| Sessions (after expiry) | 7 days | `SESSION_PURGE_DAYS` | `purgeAt` TTL index |
| **Admin audit log** | **forever** | **none, deliberately** | **no TTL index exists** |

Failures deliberately outlive healthy traffic: a 500 from three weeks ago is
still evidence, a healthy 200 is not.

The audit log has no retention knob and no delete endpoint anywhere in the API.
Trimming it is a conscious manual database operation.

> **Changing retention** only affects documents written *after* the change.
> MongoDB TTL indexes read the per-document `expiresAt`, so existing rows keep
> the window they were stamped with. To re-stamp them, update `expiresAt` in
> place with a one-off script.

---

## 4. Permissions

The section reuses the project's existing authorization model rather than
inventing a role table. `requireAdmin` already computed `req.adminLevel` from
the **live Discord role check**; until now nothing downstream read it. The
monitoring section is the first consumer.

| Level | Source | Access |
|---|---|---|
| **Super admin** | Discord **Admin** role, or the `ADMIN_DISCORD_IDS` emergency list | Everything |
| **Admin/Manager** | Discord **Manager** role | Read-only, with masked personal data |

> **There is only one way to sign in: Discord.** The email/password admin login
> and its Bearer token were removed on 2026-08-03 — a single shared password
> with no lockout that minted the app's highest privilege, and which scanners
> were actively guessing (31 failed + 64 rate-limited attempts on 2026-08-02).
> `ADMIN_DISCORD_IDS` is the break-glass path when the bot is down, and the
> only way to bootstrap the first administrator. Keep at least one id in it.

Manager can: view the overview, the users list, the request log, security
events (and review them), sessions, and basic system health.

Super admin additionally can: suspend / block / reactivate accounts, change
roles, revoke sessions, read the audit trail, see full emails and IPs, filter
the request log by exact IP, and see system internals (memory, CPU, disk, PM2,
log-collection status).

Enforced by `requireSuperAdmin` in `server/middleware/auth.js`. **Hiding a tab
in the UI is cosmetic — the server re-checks every call.**

### Guard rails

An administrator can never:

- **Moderate their own account** — blocked by comparing `req.adminUserId`.
- **Suspend or block another admin** — admin power comes from the Discord role,
  so moderation must go through removing that role first.
- **Demote the last recovery admin** — an account listed in
  `ADMIN_DISCORD_IDS` cannot be demoted from the panel.
- **Promote beyond the allowed set** — only `customer` and `admin` are accepted.
- **Delete or edit audit history** — no such endpoint exists.

Every sensitive action requires a written reason (minimum 3 characters),
enforced server-side, and is recorded in the audit log with the old and new
values, the acting admin, the timestamp and the request id.

---

## 5. How session revocation works

The project had **no revocation primitive**: JWTs lived 7 days in an httpOnly
cookie and logout only cleared the cookie, so a stolen token stayed valid.

Two mechanisms were added, both enforced in `server/lib/sessionGuard.js`:

1. **Per-session (`sid`)** — every login generates a random 24-byte session id,
   embedded in the JWT and stored **only as a SHA-256 hash**. Revoking a
   session marks that row; the guard then refuses the token.
2. **Per-account (`tv` / `tokenVersion`)** — "revoke all sessions" increments
   `User.tokenVersion`. Any token carrying an older `tv` is refused. This is
   what kills tokens that have no session record — including every token issued
   before this feature shipped.

Account status (`suspended` / `blocked`) is checked on the same path.

**Timing:** verdicts are cached for 60 seconds (the same trade-off as the
existing Discord role cache), so a revocation or suspension takes effect
everywhere within ~60s. The cache is cleared immediately on revocation, so in
practice it is usually instant.

**Availability:** if MongoDB is unreachable the guard fails **open** and returns
immediately rather than letting Mongoose buffer the query for 10 seconds.
Authentication (the JWT signature) still holds; only the extra checks are
skipped. A database outage must not take the storefront down.

**Backward compatibility:** tokens issued before this feature carry no `sid` and
no `tv`. They validate as `tv=0` with no session record, so existing logins keep
working until they expire — but account status and revoke-all apply to them
immediately, which is the property that matters.

---

## 6. Operating the request log

### Disabling or sampling

```env
# stop writing request logs entirely
API_LOGGING_ENABLED=false

# or keep one in ten successful requests (failures are always kept)
API_LOG_SUCCESS_SAMPLE_RATE=0.1
```

Both take effect on restart. Sampling only ever drops 2xx/3xx: 4xx, 5xx and
rate-limited requests are always recorded, because losing a failure record
defeats the point of the log. When sampling is active the overview tab shows a
notice so nobody reads the traffic totals as exact.

Writes are batched (200 rows or 2 seconds, whichever comes first) and flushed on
graceful shutdown. If MongoDB is down the batch is dropped rather than buffered.

### Investigating a request by its id

1. Every response carries an `X-Request-Id` header. Ask the customer for it, or
   find it in the error report.
2. Open **/admin/monitoring?tab=requests** and paste it into the *Request ID*
   filter — or go straight to
   `/admin/monitoring?tab=requests&req=<id>` to open the details drawer.
3. The drawer shows the timing, status, user, IP, user agent, referrer, the
   sanitized query and body previews, the sanitized error, and **any security
   event recorded under the same request id**.
4. `GET /api/admin/monitoring/requests/<requestId>` returns the same payload if
   you prefer the API.

The request id also appears on every audit-log row, so an admin action can be
traced back to the exact HTTP call that performed it.

---

## 7. Client IP handling

`server.js` sets `app.set('trust proxy', 1)` — production runs behind nginx.
The logger therefore reads `req.ip`, which Express has already resolved from the
trusted proxy hop. **It deliberately does not parse `X-Forwarded-For` itself**,
so a spoofed header from a client cannot poison the log.

If Cloudflare is placed in front and you need the true visitor IP rather than
Cloudflare's edge, that is a `trust proxy` configuration change in `server.js`
(and possibly `CF-Connecting-IP`), not a change here — this code follows
whatever Express is configured to trust.

---

## 8. Rolling the feature back

The feature is additive: no existing collection was migrated and no existing
field changed meaning. Rollback options, least to most invasive:

**a) Turn off logging only** (keeps the UI and the moderation tools):

```env
API_LOGGING_ENABLED=false
```

Restart. No new request logs; everything else keeps working.

**b) Hide the section from the UI** — remove the `/admin/monitoring` entry from
`NAV_GROUPS` in `client/src/pages/admin/AdminLayout.jsx` and rebuild the client.
The API stays available.

**c) Full revert** — revert the feature commit and redeploy. Because the JWT
gained only *additional* claims (`sid`, `tv`), tokens issued while the feature
was live remain valid after the revert: the old code simply ignores the extra
claims. **Nobody is logged out by the rollback.**

The four new collections (`apirequestlogs`, `securityevents`, `adminauditlogs`,
`usersessions`) are orphaned but harmless — their TTL indexes keep draining
them. Drop them manually if you want the space back; keep `adminauditlogs` if
you want to retain the audit history.

The two new `User` fields (`status`, `tokenVersion`) are additive with safe
defaults. Reverted code ignores them. **Note:** if you revert while a user is
suspended, that user regains access, because the enforcement lives in the
reverted code.

---

## 9. Performance notes

- Every list endpoint is server-side paginated with a hard page-size ceiling of
  100; nothing downloads a whole collection.
- Every filter is index-backed (see the index list in each model file).
- Free-text search is regex-**escaped** and length-capped, so `.*` matches
  nothing rather than scanning everything, and operator injection is impossible.
- Custom date ranges are clamped to 90 days for expensive reports; the response
  reports `clamped: true` and the UI says so.
- The overview runs its aggregations in a single `$facet` and caches the result
  for `MONITORING_CACHE_SECONDS` (default 30) so a dashboard left open does not
  re-run the pipelines on every poll.
- Per-user commerce/session/security stats are computed **only for the current
  page** of users, never as a whole-collection join.
