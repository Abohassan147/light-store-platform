# LIGHT STORE — متجر خدمات رقمية احترافية

> Status: this store ran in production for real customers in 2026 and has since been taken offline. The code is published as it was when it was archived.

Premium Arabic-RTL digital services shop (dark/gold identity), **bilingual (Arabic default / English under `/en`) and multi-currency (USD base with admin-enabled presentment currencies)**. Customers log in with **Discord or Google**, submit real orders (tracked in MongoDB with readable order numbers like `LS-2026-000001`), pay fixed-price services via **Stripe Checkout** (optional), and complete quote services through a **Discord ticket**.

## Screens

Captured while the store was live. It has since been taken offline, so there is no recording of it in use.

| Storefront | Services | Portfolio |
|---|---|---|
| ![Storefront home page](docs/screens/home.jpg) | ![Services catalogue](docs/screens/services.jpg) | ![Portfolio page](docs/screens/work.jpg) |

Case study: https://mohamad-slemany.pages.dev/work/light-store

## Architecture

```mermaid
flowchart LR
  B["React SPA<br/>Vite, Tailwind"]
  E["Express server<br/>REST API, SEO rendering"]
  DB[("MongoDB<br/>Mongoose")]
  ST["Stripe<br/>checkout, webhooks"]
  S3[("Amazon S3<br/>media")]
  D["Discord bot<br/>tickets, roles, log channels"]
  OA["Discord / Google<br/>OAuth"]
  B -- "/api" --> E
  E -- "per-page head tags" --> B
  E --> DB
  E --> ST
  E --> S3
  E --> D
  OA --> E
```

## Tests

`npm test` in `server/` runs 675 tests with Node's built-in runner; 668 pass. The 6 that fail are in
`test/seoLocaleRoutes.integration.test.js` and failed the same way before this copy was published.
`npm test` in `client/` runs 300 tests; all pass.

## Tech stack

- **Frontend** (`client/`): React 18 + Vite 5, Tailwind CSS 3, React Router 6, Axios, Framer Motion, Iconify
- **Backend** (`server/`): Node.js + Express 4, MongoDB + Mongoose 8, JWT + bcryptjs + cookie-parser, Stripe, discord.js 14, AWS SDK (S3) + multer, Helmet, rate limiting

## Features

- **Bilingual storefront (ar/en)** — Arabic is the default language and lives at the root URLs; English is served under the `/en/` prefix (`/en`, `/en/services`, …). The admin panel stays Arabic by design. See [Languages](#languages-arabic-default--english-under-en).
- **Multi-currency presentment** — prices are stored and computed in **USD**; customers can view and pay in admin-enabled extra currencies (EUR, ILS, AED, SAR, GBP are the admin-panel choices) converted through an automatic FX feed. See [Currencies](#currencies-usd-base--multi-currency-presentment).
- **Customer accounts** — Discord and Google OAuth on a dedicated `/login` page, plus account linking on `/account` (a Google-first customer can link Discord later, and vice versa)
- **Shopping cart** — visitors build a cart of fixed-price services with quantities (`/cart`), then price it and check out in one order (`/cart/checkout`, `POST /api/cart/preview`)
- **Coupons** — admin-managed discount codes, validated server-side at checkout (`POST /api/coupons/check`)
- **Orders** — readable numbers (`LS-2026-…`), per-service custom questions, quote/fixed pricing, admin price approval, Stripe payment, retry-payment, and a **24h unpaid-order auto-cancel sweeper** (`server/lib/orderExpiry.js`) as a backstop for missed Stripe expiry webhooks
- **In-site customer chat** — customers open conversations from the site (`/api/chat/*`); staff reply from `/admin/chat`, with unread counts and close/reopen
- **Discord bot** — order tickets, paid-role grants, customer lifecycle + loyalty tier roles, and ten per-family private log channels (orders, payments, tickets, roles, admin actions, auth, security, media, errors, system)
- **Homepage ads + home groups** — admin-managed banner/ad slots and category groups/sections that shape the homepage
- **Portfolio** — project list plus per-project pages (`/portfolio/:slugOrId`)
- **Media manager** — service/portfolio/settings/homepage images uploaded to Amazon S3 from `/admin/media`
- **Analytics dashboard** — net revenue, AOV, refunds, order/status breakdowns with a date-range picker (timezone via `ANALYTICS_TZ`)
- **SEO** — the Node server renders per-page `<head>` tags into the built SPA HTML (`server/lib/seoRender.js`) and serves `/robots.txt` + `/sitemap.xml`
- **Site policies** — six editable policy pages (terms, refund, privacy, acceptable-use, support, cookies)
- **Abuse limits** — per-route rate limiting and order/chat abuse budgets

## Languages (Arabic default / English under `/en`)

- **Arabic is the default** — root URLs (`/`, `/services`, …) are Arabic and there is **no `/ar/` prefix**. English pages live under `/en/` (`/en`, `/en/services`, …).
- **Client i18n** — the SPA uses i18next with statically bundled catalogs (`client/src/locales/{ar,en}/*.json`, namespaces: common, home, services, cart, orders, account, policies, errors). The **URL prefix is the source of truth** for the active language (`client/src/i18n/index.js`); `LocaleShell` syncs `<html lang/dir>`, the i18next language, and persists the choice to `localStorage` + the `ls_locale` cookie.
- **Server locale** — `server/middleware/locale.js` sets `req.locale` (`ar`|`en`) with precedence: `/en` path prefix → `X-Locale` header → `ls_locale` cookie → `Accept-Language` → `ar`.
- **Database English fields are optional** — localizable models (services, categories, portfolio, policies, settings, …) store Arabic base fields plus an optional `en` sub-object. On an English request, `server/lib/localize.js` overlays each **non-empty** `en.*` value onto its base twin **field-by-field**; anything missing falls back to Arabic. Arabic requests get the base document. The `en` object is always stripped from public responses, so the API shape never changes.
- **Admin panel stays Arabic** — the admin UI is intentionally not translated; it gains optional "English content" inputs for services/categories/portfolio/policies/settings (`client/src/lib/adminEnForms.js`).
- **User/order locale** — creating an order stamps the customer's `locale` (and `preferredCurrency`) onto their user document. Customer-facing Discord content — the order-ticket embed, ticket welcome message, and paid-confirmation notice — follows that stored locale (`server/lib/discordI18n.js`); staff/admin logs and the ticket panel deliberately stay Arabic.
- **Localized errors** — API errors carry a stable machine `code` (+ optional `params`); the client translates known codes through the `errors` catalog and falls back to the server's Arabic message. Cart blockers (`code`/`params`) and chat system messages (`systemCode`/`systemParams`) use the same mechanism.

## Currencies (USD base / multi-currency presentment)

- **USD is the canonical storage, pricing, and reporting currency.** All catalog amounts and the whole pricing engine (`server/lib/pricing.js`) run in USD; conversion happens once at the presentation/charge boundary (`server/lib/fx.js` `convertFromUsd`). Reporting and loyalty math aggregate on `amountUsd` (`{ $ifNull: ['$amountUsd', '$amount'] }` for legacy orders). Multi-currency requires `STRIPE_CURRENCY=usd` — on any other base the store stays single-currency.
- **Enabled currencies are admin-controlled** — `SiteSettings.currencyConfig.enabledCurrencies` (admin panel offers EUR, ILS, AED, SAR, GBP; USD is always available). A currency is only *servable* when it is enabled **and** has a usable rate.
- **The browser only sends a preference** — the SPA stores `ls_currency` in `localStorage` and sends it as the `X-Currency` header. The server resolves and validates it (`server/lib/currency.js`): query param → `X-Currency` header → `ls_currency` cookie → the signed-in user's `preferredCurrency` → the store base. Unsupported/disabled codes are silently ignored (fallback to USD) — the client is never trusted for prices.
- **Order snapshots** — every payable order freezes `amount` (charged, in `currency`), `amountUsd` (the USD total), `currency`, and `fxRate` (the USD→currency rate used) at pricing time. Retries always charge the order's own snapshotted currency.
- **Automatic FX** — rates are fetched from `FX_API_URL` (default `open.er-api.com` USD base) every `FX_REFRESH_MS` (default 12h; first fetch ~30s after boot), persisted in the `FxRates` singleton so restarts keep converting, and cached in memory for synchronous request-path use. Rates older than **72h are stale**: the storefront silently degrades to USD-only until a fetch succeeds.
- **Manual overrides and margins** — per-currency `manualRates` (admin) win over the feed and keep working even when the feed is stale; `markupPercent` (admin) is applied on top of either source to absorb Stripe's settlement FX fee.
- **Stripe minor units** — `toMinorUnits` (`server/lib/pricing.js`) converts major units ×100, except for Stripe's zero-decimal currencies (JPY, KRW, …) which charge whole units. Checkout creation and webhook verification share this one function so they can never disagree.
- **Minimum-charge fallback** — Stripe rejects charges under a per-currency minimum (`minPayable`: usd/eur 0.50, gbp 0.30, ils/aed/sar 2, unknown codes 2). If a converted cart total lands below the presentment currency's minimum, the order falls back to charging in USD instead of failing at checkout.
- **Webhook verification** — an order is marked paid only when the verified webhook session matches the snapshot exactly: amount in minor units, currency, and pricing version (`verifyPaidSession`). Mismatches set `needsAdminReview` instead of marking paid.
- ⚠️ **A currency must pass a full Stripe *Test Mode* checkout + webhook verification before being enabled in production.** Enabling a currency in admin settings only controls presentment — whether Stripe accepts charges in it depends on the Stripe account's capabilities and payment-method configuration.

## Requirements

- Node.js 18+
- MongoDB running locally (or a MongoDB Atlas URI)

## Setup

### 1. Backend

```bash
cd server
npm install
```

Create `server/.env` (copy from `.env.example`). **`server/.env.example` is the source of truth** — every variable is documented there with comments. Summary of the most important ones:

**Required:**

| Variable | Description |
|---|---|
| `MONGO_URI` | e.g. `mongodb://127.0.0.1:27017/lightstore` |
| `JWT_SECRET` | long random string (keep secret) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | first admin login (hashed with bcrypt on creation) |
| `CLIENT_URL` | allowed CORS origin, e.g. `http://localhost:5173` |
| `SERVER_URL` | backend base URL, e.g. `http://localhost:5000` (used for the OAuth redirect URIs) |
| `PORT` | API port, default `5000` |

**Optional — each block is independent and can be left empty:**

| Block | Key variables |
|---|---|
| Discord OAuth (customer login) | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, optional `DISCORD_REDIRECT_URI` override |
| Google OAuth (customer login) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `GOOGLE_REDIRECT_URI` override |
| Admin access via Discord | `ADMIN_DISCORD_IDS` (comma-separated IDs promoted to admin on next Discord login) |
| Discord bot (tickets + roles) | `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_TICKET_CATEGORY_ID`; staff roles (`DISCORD_ADMIN_ROLE_ID`, `DISCORD_MANAGER_ROLE_ID`, `DISCORD_STAFF_ROLE_ID`); customer lifecycle + loyalty tier role IDs |
| Discord log channels | ten per-family channels: `DISCORD_ORDERS_LOG_CHANNEL_ID`, `DISCORD_PAYMENT_…`, `DISCORD_TICKETS_…`, `DISCORD_ROLES_…`, `DISCORD_ADMIN_ACTIONS_…`, `DISCORD_AUTH_…`, `DISCORD_SECURITY_…`, `DISCORD_MEDIA_…`, `DISCORD_ERRORS_…`, `DISCORD_SYSTEM_LOG_CHANNEL_ID` — each optional and independent, no fallback rerouting |
| Order webhook fallback | `DISCORD_ADMIN_WEBHOOK_URL` (used only when the bot is not configured) |
| Amazon S3 (image uploads) | `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET`, optional `AWS_S3_PUBLIC_BASE_URL` |
| Stripe | `STRIPE_ENABLED`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY` — with `STRIPE_ENABLED=false` everything works, fixed-price services just use the quote flow |
| FX / multi-currency | `FX_API_URL` (rate feed, default `https://open.er-api.com/v6/latest/USD`), `FX_REFRESH_MS` (refresh interval, default 12h, minimum 60s) — both optional; the store is USD-only until currencies are enabled in admin settings |
| Misc | `CLIENT_DIST` (override the built-SPA location the SEO layer serves), `ANALYTICS_TZ` (dashboard timezone, default `UTC`) |

### Discord Developer Portal setup

1. Create an application at <https://discord.com/developers/applications> → **OAuth2**.
2. Copy **Client ID** and **Client Secret** into `.env`.
3. Under **Redirects**, add exactly: `http://localhost:5000/api/auth/discord/callback` (and your production `SERVER_URL/api/auth/discord/callback` when deploying).
4. Scopes used: `identify email` — requested automatically by the backend.

### Google OAuth setup

1. In <https://console.cloud.google.com> → APIs & Services → Credentials, create an **OAuth client ID** (Web application).
2. Copy the client ID and secret into `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
3. Register the redirect URI: `SERVER_URL/api/auth/google/callback`.

### Discord bot setup (order tickets + paid roles)

The bot is optional — without `DISCORD_BOT_TOKEN` + `DISCORD_GUILD_ID` the site behaves exactly as before (static ticket URL from site settings).

1. In the same Discord application (or a new one) open the **Bot** tab, create the bot and copy the token into `DISCORD_BOT_TOKEN`. No privileged intents are needed.
2. Invite it to your server with this URL (replace `CLIENT_ID`):
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot&permissions=268520464`
   (View Channels, Manage Channels, Manage Roles, Send Messages, Embed Links, Read Message History)
3. Fill `DISCORD_GUILD_ID` (server ID), and optionally `DISCORD_TICKET_CATEGORY_ID`, the staff role IDs, and the per-family log channel IDs (enable Developer Mode in Discord to copy IDs). **Give every log variable its own channel** — some events are logged to two families on purpose, so sharing a channel duplicates them; the bot's startup report flags any overlap.
4. **Role hierarchy:** drag the bot's role **above** any role it should grant, and give it access to the ticket category. Roles configured per service (لوحة الإدارة → الخدمات → معرّف رتبة ديسكورد) are granted **only after the Stripe webhook verifies payment** — never at order time.
5. What the bot does: on every order it posts to the orders log channel and opens a private `ticket-ls-…` channel visible only to the customer, the staff role and the bot. When Stripe confirms payment it posts the confirmation in the ticket and grants the configured role. If the customer is not in the server, the order still succeeds and the log channel gets a warning. If the bot is down or lacks permissions, orders are never affected.

### Stripe setup

> ⚠️ **Never commit `server/.env`** or paste Stripe secrets into frontend code, logs, or reports. Keys live only in `process.env` on the backend.

1. Put your secret key in `STRIPE_SECRET_KEY` and set `STRIPE_ENABLED=true`.
   - **Local testing:** use a **test** key (`sk_test_...`). Test cards like `4242 4242 4242 4242` do **not** work with live keys.
   - **Live keys** (`sk_live_...`) additionally require the Stripe account to be fully activated **with at least one payment method (e.g. Cards) enabled for your currency** in Dashboard → Settings → Payment methods. If none is enabled, Checkout Session creation fails with "No valid payment method types" and the order safely falls back to the quote/ticket flow (a warning is shown on the success screen and logged by the backend).
2. Webhook endpoint (dashboard → Developers → Webhooks): `SERVER_URL/api/payments/stripe/webhook`, events: `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_failed`. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
3. **Local testing** with the Stripe CLI:
   ```bash
   stripe listen --forward-to localhost:5000/api/payments/stripe/webhook
   # prints a whsec_... — put it in STRIPE_WEBHOOK_SECRET and restart the server
   ```
   Pay with test card `4242 4242 4242 4242`, any future date, any CVC.
4. Only services with **نوع التسعير = سعر ثابت**, a numeric amount, and **الدفع الإلكتروني** enabled go through Stripe. Orders are marked paid **only** by the verified webhook — never by the success page.
5. The seeded fixed-price test service is **`discord-promotion-posts`** (الإعلانات الترويجية): `priceType: fixed`, `priceAmount: 10`, `allowOnlinePayment: true`. Order it at `/services/discord-promotion-posts/order` to test checkout end-to-end.
6. Unpaid orders don't linger: Stripe checkout sessions expire ~24h after creation (the `checkout.session.expired` webhook cancels the order), and a server-side sweeper cancels any order still unpaid after 24 hours as a backstop.

Create the first admin + default categories + sample services (safe to re-run):

```bash
npm run seed
```

Run the API:

```bash
npm run dev      # auto-restart on changes
# or: npm start
```

Run the backend test suite (430 tests, `node:test`):

```bash
npm test         # runs node --test
```

### 2. Frontend

```bash
cd client
npm install
npm run dev      # http://localhost:5173
```

The dev server proxies `/api` to `http://localhost:5000`. For production builds, set `VITE_API_URL` if the API lives on another domain, then `npm run build` (output in `client/dist`).

## Production serving & deploy

In production the Node server itself serves the SPA HTML: page requests flow through the SEO layer (`server/lib/seoRender.js`), which injects per-page `<head>` tags (title, description, canonical, OG) into the built `client/dist/index.html` before responding, and also answers `/robots.txt` and `/sitemap.xml`. nginx proxies page requests to Node (via the `@seo_render` location) rather than serving the HTML statically — static assets can still come from nginx/`dist`, but the HTML must come from Node. `CLIENT_DIST` overrides where the built SPA is read from.

The server-specific deploy notes are not part of this public copy. Monitoring is documented in [`docs/MONITORING.md`](docs/MONITORING.md).

## Admin panel

- Login at **`/admin/login`** with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (created by the seed script). Accounts listed in `ADMIN_DISCORD_IDS` are promoted to admin on their next Discord login.
- **Dashboard**: analytics — net revenue, average order value, refunds and order breakdowns over a selectable date range (timezone from `ANALYTICS_TZ`).
- Pages: **الطلبات** (`/admin/orders` — status, private notes, per-order ticket URL, price approval, refund amounts, Discord retry/sync actions, filters), **المحادثات** (`/admin/chat` — in-site customer chat), **الخدمات**, **الكوبونات** (`/admin/coupons`), **التصنيفات** (+ home groups/sections), **الأعمال** (portfolio), **إعلانات الرئيسية** (`/admin/homepage-ads`), **الوسائط** (`/admin/media` — S3 uploads), **السياسات** (`/admin/policies` — the six policy pages), and **الإعدادات** (site name, subtitle, logo, Discord invite + ticket URLs, social links, footer text, maintenance mode).

## How ordering works

1. The customer clicks **اطلب الآن** — if not logged in, they're sent to `/login` to sign in with Discord or Google and returned to the order form afterwards.
2. The order form shows the service summary, its custom questions, and a notes field. Submitting creates a real order in MongoDB with a readable number (`LS-2026-000001`). Alternatively, fixed-price services can be added to the **cart** with quantities (`/cart` — no login needed to build it) and checked out together at `/cart/checkout`, optionally with a coupon code.
3. **Fixed-price + online payment** services: the customer is redirected to Stripe Checkout; the webhook marks the order paid. Orders unpaid after 24h are cancelled automatically.
4. **All other services** (quote / starts-from): the success screen shows the order number, a copyable message (`رقم الطلب: ... - الخدمة: ...`), and a button opening the Discord ticket URL from site settings.
5. Customers track everything under **طلباتي** (`/account/orders`), manage linked login providers under `/account`, and can message support through the in-site chat; admins manage all orders under `/admin/orders` (status, private notes, per-order ticket URL, filters by status/payment/service/date).
6. Services marked **غير متاح** stay visible but cannot be ordered.

## Testing the full flow

1. Start MongoDB, then the backend (`server`: `npm run dev`), then the frontend (`client`: `npm run dev`).
2. Open `http://localhost:5173`, go to **`/login`** and sign in with Discord or Google.
3. Open any service → **اطلب الآن** → fill the questions → submit. Quote services show the order-number success screen; fixed-price services (e.g. الإعلانات الترويجية) redirect to Stripe when `STRIPE_ENABLED=true`. Or add fixed-price services to the cart and check out from `/cart/checkout`.
4. Check **طلباتي** for the order, then log in at `/admin/login` → **الطلبات** to manage it.
5. For Stripe: complete a test payment and confirm the order flips to **مدفوع** (requires the webhook to be running — see Stripe setup).
6. Backend unit/integration suite: `cd server && npm test` (`node --test`, no external services needed).

## API overview

High-level namespaces (see `server/routes/` for the full picture):

- **Public** (`/api/...`): services, categories, settings, portfolio (list + per-project), homepage ads, home groups, and `GET /api/policies/:key` for the six policies (`terms`, `refund`, `privacy`, `acceptable-use`, `support`, `cookies`)
- **Auth** (`/api/auth/...`): `POST /login` (admin), Discord OAuth (`/discord` → `/discord/callback`), Google OAuth (`/google` → `/google/callback`) — both also work in link mode to attach a second provider — plus `/me` and `/logout`
- **Orders** (`/api/orders/...`, cookie session): create (single service or cart items), retry payment, `GET /my`, `GET /my/:id`
- **Cart** (`/api/cart/...`): server-side price preview for the cart (quantities, coupon applied)
- **Coupons** (`/api/coupons/...`): coupon validation at checkout
- **Chat** (`/api/chat/...`): customer conversations/messages/unread, plus staff-only `/api/chat/admin/...` endpoints (reply, mark read, close/reopen)
- **Payments**: `POST /api/payments/stripe/webhook` (signature-verified, raw body)
- **Admin** (`/api/admin/...`, JWT required): stats + analytics + alerts, CRUD on services / categories / home-groups / portfolio / coupons / policies / homepage-ads / media (S3), settings, ticket transcripts, and orders (status, notes, ticket URL, price approval, refund amount, Discord retry/sync — **no delete by design**, cancel via status)
- **SEO** (served by Node, not the SPA): `GET /robots.txt`, `GET /sitemap.xml`, and the catch-all page handler that injects per-page head tags into the built SPA HTML
