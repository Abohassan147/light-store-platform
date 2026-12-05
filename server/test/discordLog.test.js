// Unit tests for routed Discord logging: the 10-channel resolver, fail-safe
// transport, safe diffs/redaction/error sanitizing, and the pure embed
// builders. Ticket channel naming has its own suite in ticketChannelName.test.js.
// No Discord client is ever logged in here — the bot is disabled (no
// DISCORD_BOT_TOKEN in the test env), which also exercises the fail-safe paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import {
  LOG_CHANNEL_ENV,
  LOG_KINDS,
  resolveLogChannelId,
  sendLog,
  finalizeLogPayload,
  shortId,
  safeDiff,
  formatLogValue,
  sanitizeError,
  baseLogEmbed,
  COLORS,
  logOrderCreated,
  logRoleEvent,
  logTicketEvent,
  logAuthEvent,
  logSecurityEvent,
  logMediaEvent,
  logSystemEvent,
  logError,
  logAdminAction,
  buildOrderCreatedEmbed,
  buildPriceApprovedEmbed,
  buildPaymentSuccessEmbed,
  buildPaymentMismatchEmbed,
  buildAdminActionEmbed,
} from '../lib/discordLog.js';

const ORDER_NUMBER = 'LS-2026-000010';

const baseOrder = (overrides = {}) => ({
  _id: '665f00000000000000000001',
  orderNumber: ORDER_NUMBER,
  status: 'quote_requested',
  paymentStatus: 'not_required',
  amount: 0,
  currency: 'usd',
  pricingVersion: 1,
  serviceSnapshot: { title: 'برمجة بوت ديسكورد مخصص', priceType: 'quote' },
  discordTicketChannelId: '111222333444555666',
  createdAt: new Date('2026-07-10T12:00:00Z'),
  policyAcceptance: {
    acceptedTerms: true,
    acceptedRefundPolicy: true,
    ipAddress: '203.0.113.77',
    userAgent: 'SecretAgent/1.0 (leak-canary)',
  },
  ...overrides,
});

const embedJson = (embed) => JSON.stringify(embed.toJSON());

// ---------- channel routing ----------

test('all 10 required log kinds exist and map to their dedicated env vars', () => {
  assert.deepEqual(LOG_KINDS.sort(), [
    'admin', 'auth', 'errors', 'media', 'orders',
    'payments', 'roles', 'security', 'system', 'tickets',
  ].sort());
  assert.equal(LOG_CHANNEL_ENV.orders, 'DISCORD_ORDERS_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.payments, 'DISCORD_PAYMENT_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.tickets, 'DISCORD_TICKETS_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.roles, 'DISCORD_ROLES_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.admin, 'DISCORD_ADMIN_ACTIONS_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.auth, 'DISCORD_AUTH_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.security, 'DISCORD_SECURITY_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.media, 'DISCORD_MEDIA_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.errors, 'DISCORD_ERRORS_LOG_CHANNEL_ID');
  assert.equal(LOG_CHANNEL_ENV.system, 'DISCORD_SYSTEM_LOG_CHANNEL_ID');
});

test('routing: every kind resolves ONLY from its own env var', () => {
  const env = Object.fromEntries(
    LOG_KINDS.map((kind, i) => [LOG_CHANNEL_ENV[kind], String(100 + i)])
  );
  for (const [i, kind] of LOG_KINDS.entries()) {
    assert.equal(resolveLogChannelId(kind, env), String(100 + i));
  }
});

test('routing: a missing env var resolves to empty — never another channel', () => {
  // Only orders configured: every OTHER kind must come back empty, proving
  // there is no fallback from payments/tickets/etc. onto the orders channel
  const env = { DISCORD_ORDERS_LOG_CHANNEL_ID: '111' };
  assert.equal(resolveLogChannelId('orders', env), '111');
  for (const kind of LOG_KINDS.filter((k) => k !== 'orders')) {
    assert.equal(resolveLogChannelId(kind, env), '');
  }
});

test('routing: unknown kinds resolve to empty', () => {
  assert.equal(resolveLogChannelId('general', { DISCORD_LOG_CHANNEL_ID: '333' }), '');
  assert.equal(resolveLogChannelId('payment', { DISCORD_PAYMENT_LOG_CHANNEL_ID: '222' }), '');
  assert.equal(resolveLogChannelId('', {}), '');
});

test('no hardcoded channel ids (snowflakes) in the logging module source', () => {
  const src = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'discordLog.js'),
    'utf8'
  );
  assert.doesNotMatch(src, /\b\d{17,20}\b/, 'discordLog.js must not contain literal Discord ids');
});

// ---------- transport fail-safety ----------

test('sendLog fails safe for every kind when the bot is not ready (no throw, false)', async () => {
  for (const kind of LOG_KINDS) {
    assert.equal(await sendLog(kind, { content: 'x' }), false);
  }
});

test('sendLog drops unknown kinds without throwing', async () => {
  assert.equal(await sendLog('nope', { content: 'x' }), false);
  assert.equal(await sendLog(undefined, { content: 'x' }), false);
});

test('every log helper fails safe when the bot is disabled', async () => {
  assert.equal(
    await logOrderCreated(baseOrder(), { serviceTitle: 'x', customerName: 'x', payable: false }),
    false
  );
  assert.equal(await logRoleEvent({ result: 'success', order: baseOrder(), roleId: '1' }), false);
  assert.equal(await logTicketEvent({ title: 'x' }), false);
  assert.equal(await logAuthEvent({ event: 'x' }), false);
  assert.equal(await logSecurityEvent({ event: 'x' }), false);
  assert.equal(await logMediaEvent({ event: 'x' }), false);
  assert.equal(await logSystemEvent({ title: 'x' }), false);
  assert.equal(await logError({ module: 'x', operation: 'y', err: new Error('boom') }), false);
  assert.equal(await logAdminAction({ action: 'x' }), false);
});

test('finalizeLogPayload always disables mentions and stamps the footer', () => {
  const embed = baseLogEmbed(COLORS.info, 'test');
  embed.data.footer = undefined; // simulate a builder that forgot the footer
  const final = finalizeLogPayload({ content: '@everyone <@&123>', embeds: [embed] });
  assert.deepEqual(final.allowedMentions, { parse: [] });
  assert.equal(final.embeds[0].data.footer.text, 'LIGHT STORE');
  assert.ok(final.embeds[0].data.timestamp, 'timestamp must be set');
  assert.equal(final.content, '@everyone <@&123>'); // rendered but never pings
});

// ---------- safeDiff / redaction ----------

test('safeDiff returns ONLY the fields that actually changed', () => {
  const before = { title: 'A', price: 20, available: true, sortOrder: 1 };
  const after = { title: 'A', price: 25, available: false, sortOrder: 1 };
  const changes = safeDiff(before, after);
  assert.deepEqual(
    changes.map((c) => c.field).sort(),
    ['available', 'price']
  );
  const price = changes.find((c) => c.field === 'price');
  assert.equal(price.before, '20');
  assert.equal(price.after, '25');
});

test('safeDiff respects an explicit field allow-list (never the whole document)', () => {
  const before = { title: 'A', hidden: 'x', internal: 1 };
  const after = { title: 'B', hidden: 'y', internal: 2 };
  const changes = safeDiff(before, after, { fields: ['title'] });
  assert.deepEqual(changes, [{ field: 'title', before: 'A', after: 'B' }]);
});

test('safeDiff redacts secret-named fields but still reports the change', () => {
  const changes = safeDiff(
    { botToken: 'old-secret', apiSecret: 'a', password: 'x', title: 'T' },
    { botToken: 'new-secret', apiSecret: 'b', password: 'y', title: 'T' }
  );
  for (const c of changes) {
    assert.equal(c.before, '[REDACTED]');
    assert.equal(c.after, '[REDACTED]');
  }
  const joined = JSON.stringify(changes);
  assert.doesNotMatch(joined, /old-secret|new-secret/);
});

test('safeDiff skips mongoose internals and formats empties as غير محدد', () => {
  const changes = safeDiff(
    { _id: '1', __v: 0, createdAt: new Date(), discordRoleId: '' },
    { _id: '2', __v: 1, createdAt: new Date(2), discordRoleId: '123456789012345678' }
  );
  assert.deepEqual(changes.map((c) => c.field), ['discordRoleId']);
  assert.equal(changes[0].before, 'غير محدد');
  assert.equal(changes[0].after, '123456789012345678');
});

test('formatLogValue truncates long values and redacts secret-looking strings', () => {
  const long = 'x'.repeat(500);
  assert.ok(formatLogValue(long).length <= 121);
  const redacted = formatLogValue('key sk_live_ABCDEF123456 leaked');
  assert.doesNotMatch(redacted, /sk_live_ABCDEF123456/);
  assert.match(redacted, /\[REDACTED\]/);
});

// ---------- sanitizeError ----------

test('sanitizeError strips filesystem paths and secret values, keeps name/code', () => {
  const err = new Error(
    'ENOENT at C:\\LIGHT STORE GIT\\server\\secret.js and /home/deploy/app/index.js with whsec_ABC123XYZ'
  );
  err.code = 'ENOENT';
  const safe = sanitizeError(err);
  assert.equal(safe.name, 'Error');
  assert.equal(safe.code, 'ENOENT');
  assert.doesNotMatch(safe.message, /LIGHT STORE GIT|home\/deploy/);
  assert.doesNotMatch(safe.message, /whsec_ABC123XYZ/);
  assert.match(safe.message, /\[path\]/);
  assert.ok(safe.message.length <= 300);
});

test('sanitizeError never returns a stack trace and handles non-Error inputs', () => {
  const safe = sanitizeError('plain failure string');
  assert.equal(safe.message, 'plain failure string');
  assert.equal(sanitizeError(undefined).message, 'unknown error');
  assert.ok(!('stack' in sanitizeError(new Error('x'))));
});

// ---------- admin action embed ----------

test('admin action embed carries actor, action, entity and Before/After lines only for changes', () => {
  const embed = buildAdminActionEmbed({
    actorName: 'BossAdmin',
    actorId: '999888777666555444',
    action: 'تعديل خدمة',
    entityType: 'service',
    entityLabel: 'برمجة بوت',
    entityId: 'abc123',
    changes: safeDiff({ price: 20, autoCreateTicket: false }, { price: 25, autoCreateTicket: true }),
    result: 'نجاح',
  });
  const json = embedJson(embed);
  assert.equal(embed.toJSON().color, COLORS.admin);
  assert.match(json, /BossAdmin/);
  assert.match(json, /999888777666555444/);
  assert.match(json, /تعديل خدمة/);
  assert.match(json, /price/);
  assert.match(json, /20/);
  assert.match(json, /25/);
  assert.match(json, /autoCreateTicket/);
  assert.match(json, /Before ← After|التغييرات/);
  assert.match(json, /LIGHT STORE/); // unified footer
});

test('failed admin actions render red', () => {
  const embed = buildAdminActionEmbed({ action: 'حذف خدمة', result: 'فشل' });
  assert.equal(embed.toJSON().color, COLORS.error);
});

// ---------- order created embed ----------

test('quote order logs as a pricing request', () => {
  const embed = buildOrderCreatedEmbed(baseOrder(), {
    serviceTitle: 'برمجة بوت ديسكورد مخصص',
    customerName: 'Ahmed',
    payable: false,
  });
  const json = embedJson(embed);
  assert.match(embed.toJSON().title, /طلب تسعير جديد/);
  assert.match(json, /حسب الطلب/);
  assert.match(json, /بانتظار تحديد السعر/);
  assert.match(json, /<#111222333444555666>/); // ticket mention, never "unknown"
});

test('fixed payable order logs as a direct-payment order, NOT a pricing request', () => {
  const embed = buildOrderCreatedEmbed(
    baseOrder({
      status: 'pending_payment',
      paymentStatus: 'pending',
      amount: 25,
      serviceSnapshot: { title: 'x', priceType: 'fixed' },
    }),
    { serviceTitle: 'x', customerName: 'Ahmed', payable: true }
  );
  const title = embed.toJSON().title;
  assert.match(title, /طلب جديد — دفع مباشر/);
  assert.doesNotMatch(title, /طلب تسعير/);
  assert.match(embedJson(embed), /25 USD/);
});

test('missing ticket renders as غير متاحة — never unknown', () => {
  const embed = buildOrderCreatedEmbed(baseOrder({ discordTicketChannelId: '' }), {
    serviceTitle: 'x',
    payable: false,
  });
  const json = embedJson(embed);
  assert.match(json, /غير متاحة/);
  assert.doesNotMatch(json, /unknown/i);
});

// ---------- price approved embed ----------

test('price approval embed carries admin name, previous and final price', () => {
  const order = baseOrder({
    status: 'pending_payment',
    paymentStatus: 'pending',
    amount: 50,
    priceNote: 'سعر متفق عليه في التذكرة',
    pricing: {
      basePrice: 60,
      manualDiscountAmount: 10,
      finalPrice: 50,
    },
  });
  const json = embedJson(
    buildPriceApprovedEmbed(order, {
      serviceTitle: 'برمجة بوت',
      customerName: 'Ahmed',
      adminName: 'BossAdmin',
      previousAmount: 0,
    })
  );
  assert.match(json, /تم اعتماد سعر الطلب/);
  assert.match(json, /BossAdmin/);
  assert.match(json, /لم يكن محدداً/); // previous amount was 0
  assert.match(json, /60 USD/);
  assert.match(json, /50 USD/);
  assert.match(json, /سعر متفق عليه في التذكرة/);
});

// ---------- payment embeds ----------

test('payment success embed shows amount, coupon and a SHORTENED session id', () => {
  const order = baseOrder({
    status: 'paid',
    paymentStatus: 'paid',
    amount: 18,
    paidAt: new Date(),
    stripeSessionId: 'cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0',
    coupon: { code: 'SAVE10', discountAmount: 2 },
    pricing: { basePrice: 25, serviceDiscountAmount: 5, manualDiscountAmount: 0, finalPrice: 18 },
  });
  const json = embedJson(buildPaymentSuccessEmbed(order, { serviceTitle: 'x', customerName: 'Ahmed' }));
  assert.match(json, /تم الدفع بنجاح/);
  assert.match(json, /18 USD/);
  assert.match(json, /SAVE10/);
  assert.doesNotMatch(json, /cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0/); // full id never shown
  assert.match(json, /cs_test_a1…/);
});

test('mismatch embed reports expected vs received amount/currency/version', () => {
  const order = baseOrder({
    status: 'pending_payment',
    paymentStatus: 'pending',
    amount: 45,
    pricingVersion: 2,
  });
  const session = {
    id: 'cs_test_stale_session_123456',
    amount_total: 3000,
    currency: 'eur',
    metadata: { pricingVersion: '1' },
  };
  const json = embedJson(buildPaymentMismatchEmbed(order, session, 'amount mismatch (session=3000, expected=4500)'));
  assert.match(json, /مشكلة في دفع الطلب/);
  assert.match(json, /4500/); // expected minor units
  assert.match(json, /3000/); // received
  assert.match(json, /USD \/ EUR/);
  assert.match(json, /2 \/ 1/); // pricingVersion expected / received
});

// ---------- leaks + shortId ----------

test('embeds never leak IP, user agent or secret-like values', () => {
  const order = baseOrder({ amount: 25, stripeSessionId: 'cs_test_secretsecretsecret123456' });
  const everything = [
    buildOrderCreatedEmbed(order, { serviceTitle: 'x', customerName: 'Ahmed', payable: false }),
    buildPriceApprovedEmbed(order, { adminName: 'A', previousAmount: 0 }),
    buildPaymentSuccessEmbed(order, {}),
    buildPaymentMismatchEmbed(order, { amount_total: 1, currency: 'usd', metadata: {} }, 'x'),
    buildAdminActionEmbed({
      action: 'x',
      changes: safeDiff({ apiToken: 'super-secret-token' }, { apiToken: 'rotated' }),
    }),
  ]
    .map(embedJson)
    .join(' ');
  assert.doesNotMatch(everything, /203\.0\.113\.77/, 'IP address leaked');
  assert.doesNotMatch(everything, /SecretAgent/, 'user agent leaked');
  assert.doesNotMatch(everything, /super-secret-token/, 'secret field value leaked');
  assert.doesNotMatch(everything, /sk_live|sk_test|whsec_/, 'stripe secret pattern leaked');
});

test('shortId never returns the full long id', () => {
  assert.equal(shortId(''), '—');
  assert.equal(shortId('cs_short'), 'cs_short');
  const long = 'cs_live_ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  assert.ok(shortId(long).length < long.length);
  assert.ok(shortId(long).includes('…'));
});
