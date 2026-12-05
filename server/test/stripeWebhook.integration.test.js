// Integration tests for the REAL Stripe webhook handler (routes/stripeWebhook.js).
// Payment truth lives in that handler, yet only its verifyPaidSession helper was
// unit-tested before this file. Here we drive the whole handler over HTTP with
// genuinely signed events — Stripe's constructEvent / generateTestHeaderString
// are pure HMAC (no network), so a fake sk_test_ key + a known whsec_ secret let
// us exercise it fully offline.
//
// Runs against a THROWAWAY local database and self-skips when MongoDB is
// unreachable. No real Stripe, Discord, or network calls happen (the bot is
// unconfigured, so every fire-and-forget side effect no-ops).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';

// Env MUST be set before importing lib/stripe.js (it reads the key at module load).
process.env.STRIPE_ENABLED = 'true';
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_fake_for_hmac_only';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret_for_local_signing';

const { stripe } = await import('../lib/stripe.js');
const { default: stripeWebhook } = await import('../routes/stripeWebhook.js');
const Order = (await import('../models/Order.js')).default;
const Coupon = (await import('../models/Coupon.js')).default;

const TEST_URI = process.env.TEST_MONGO_URI_WEBHOOK || 'mongodb://127.0.0.1:27017/lightstore_test_webhook';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — every test self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

// Minimal app mounting ONLY the webhook, exactly as server.js does (raw body).
const app = express();
app.post('/webhook', express.raw({ type: 'application/json' }), stripeWebhook);
const server = http.createServer(app);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

// POST a signed event; pass badSignature to simulate tampering / wrong secret.
async function deliver(type, object, { badSignature = false } = {}) {
  const payload = JSON.stringify({
    id: `evt_test_${Date.now()}_${Math.round(Number(process.hrtime.bigint() % 100000n))}`,
    object: 'event',
    api_version: '2026-06-24.dahlia',
    type,
    data: { object },
  });
  const header = badSignature
    ? 't=1,v1=deadbeef'
    : stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
  const res = await fetch(`http://127.0.0.1:${port}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'stripe-signature': header },
    body: payload,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

let orderSeq = 0;
const makeOrder = (overrides = {}) =>
  Order.create({
    orderNumber: `WHK-${Date.now()}-${(orderSeq += 1)}`,
    user: new mongoose.Types.ObjectId(),
    service: new mongoose.Types.ObjectId(),
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 90,
    currency: 'usd',
    pricingVersion: 1,
    stripeSessionId: `cs_test_${(orderSeq)}`,
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...overrides,
  });

// A completed session that MATCHES the given order (amount in minor units).
const matchingSession = (order) => ({
  id: order.stripeSessionId,
  object: 'checkout.session',
  payment_status: 'paid',
  amount_total: Math.round(order.amount * 100),
  currency: 'usd',
  payment_intent: 'pi_test_123',
  metadata: { pricingVersion: String(order.pricingVersion), orderId: String(order._id) },
});

test('valid signed checkout.session.completed marks the order PAID', { skip }, async () => {
  const order = await makeOrder();
  const { status, body } = await deliver('checkout.session.completed', matchingSession(order));
  assert.equal(status, 200);
  assert.equal(body.received, true);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'paid');
  assert.equal(fresh.status, 'paid');
  assert.ok(fresh.paidAt, 'paidAt stamped');
  assert.equal(fresh.stripePaymentIntentId, 'pi_test_123');
});

test('duplicate delivery is idempotent — coupon counted exactly once', { skip }, async () => {
  const coupon = await Coupon.create({ code: 'WH10', type: 'percent', value: 10 });
  const order = await makeOrder({
    coupon: { couponId: coupon._id, code: coupon.code, type: 'percent', value: 10, discountAmount: 10 },
  });
  const session = matchingSession(order);
  const first = await deliver('checkout.session.completed', session);
  const second = await deliver('checkout.session.completed', session);
  const third = await deliver('checkout.session.completed', session);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 200);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'paid');
  const freshCoupon = await Coupon.findById(coupon._id);
  assert.equal(freshCoupon.usedCount, 1, 'coupon incremented exactly once across 3 deliveries');
});

test('a bad signature is rejected with 400 and never touches the order', { skip }, async () => {
  const order = await makeOrder();
  const { status } = await deliver('checkout.session.completed', matchingSession(order), { badSignature: true });
  assert.equal(status, 400);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'pending', 'order untouched');
});

test('amount mismatch is flagged for admin review — NOT marked paid', { skip }, async () => {
  const order = await makeOrder();
  const tampered = { ...matchingSession(order), amount_total: 500 }; // $5 instead of $90
  const { status } = await deliver('checkout.session.completed', tampered);
  assert.equal(status, 200); // acknowledged, but...
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'pending', 'never paid on mismatch');
  assert.equal(fresh.needsAdminReview, true);
  assert.match(fresh.adminReviewReason, /amount mismatch/);
});

test('currency mismatch is flagged for admin review — NOT marked paid', { skip }, async () => {
  const order = await makeOrder();
  const tampered = { ...matchingSession(order), currency: 'eur' };
  await deliver('checkout.session.completed', tampered);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'pending');
  assert.equal(fresh.needsAdminReview, true);
  assert.match(fresh.adminReviewReason, /currency mismatch/);
});

test('stale pricingVersion is refused — NOT marked paid', { skip }, async () => {
  const order = await makeOrder({ pricingVersion: 2 });
  const staleSession = { ...matchingSession(order), metadata: { pricingVersion: '1' } };
  await deliver('checkout.session.completed', staleSession);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'pending');
  assert.equal(fresh.needsAdminReview, true);
  assert.match(fresh.adminReviewReason, /pricing version mismatch/);
});

test('a payment for a CANCELLED order never resurrects it — flagged for review', { skip }, async () => {
  const order = await makeOrder({ status: 'cancelled', paymentStatus: 'cancelled' });
  const { status } = await deliver('checkout.session.completed', matchingSession(order));
  assert.equal(status, 200); // acknowledged, but...
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.status, 'cancelled', 'stays cancelled');
  assert.equal(fresh.paymentStatus, 'cancelled', 'never marked paid');
  assert.equal(fresh.needsAdminReview, true);
  assert.match(fresh.adminReviewReason, /cancelled order/);
});

test('event for a non-existent order is acknowledged (200) without crashing', { skip }, async () => {
  const { status, body } = await deliver('checkout.session.completed', {
    id: 'cs_test_nobody',
    object: 'checkout.session',
    payment_status: 'paid',
    amount_total: 9000,
    currency: 'usd',
    metadata: {},
  });
  assert.equal(status, 200);
  assert.equal(body.received, true);
});

test('checkout.session.expired cancels a still-pending order', { skip }, async () => {
  const order = await makeOrder();
  await deliver('checkout.session.expired', {
    id: order.stripeSessionId,
    object: 'checkout.session',
    metadata: { pricingVersion: '1' },
  });
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'cancelled');
  assert.equal(fresh.status, 'cancelled');
});

test('expired event does NOT cancel an already-paid order', { skip }, async () => {
  const order = await makeOrder();
  await deliver('checkout.session.completed', matchingSession(order)); // pay it
  await deliver('checkout.session.expired', {
    id: order.stripeSessionId,
    object: 'checkout.session',
    metadata: { pricingVersion: '1' },
  });
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'paid', 'paid order stays paid');
});

test('async_payment_succeeded marks a pending order paid', { skip }, async () => {
  const order = await makeOrder();
  const { status } = await deliver('checkout.session.async_payment_succeeded', matchingSession(order));
  assert.equal(status, 200);
  const fresh = await Order.findById(order._id);
  assert.equal(fresh.paymentStatus, 'paid');
});

// ---------- the paid-notice claim (duplicate messages inside a ticket) ----------
// onOrderPaid posts ONE confirmation into the customer's own ticket channel.
// Two deliveries racing each other both read a still-pending order and both
// reach that send, so the claim — not the paymentStatus check — is what makes
// the notice single. Tested at the claim itself: onOrderPaid needs a live bot.

test('the ticket paid-notice claim has exactly one winner under concurrency', { skip }, async () => {
  const order = await makeOrder();
  const claim = () =>
    Order.findOneAndUpdate(
      { _id: order._id, ticketPaidNoticeAt: null },
      { $set: { ticketPaidNoticeAt: new Date() } }
    );
  const winners = (await Promise.all([claim(), claim(), claim(), claim()])).filter(Boolean);
  assert.equal(winners.length, 1, 'exactly one delivery may announce the payment');

  // …and it stays claimed for every later redelivery
  assert.equal(await claim(), null);
});

test('releasing the claim lets a redelivery post the notice that failed', { skip }, async () => {
  const order = await makeOrder();
  const claim = () =>
    Order.findOneAndUpdate(
      { _id: order._id, ticketPaidNoticeAt: null },
      { $set: { ticketPaidNoticeAt: new Date() } }
    );
  assert.ok(await claim());
  // Discord send failed → orderTickets releases the claim
  await Order.updateOne({ _id: order._id }, { $set: { ticketPaidNoticeAt: null } });
  assert.ok(await claim(), 'a released claim can be retaken');
});

// ---------- the ticket-CREATION claim (deferred tickets, created on payment) ----------
// Payable orders get no channel before payment; onOrderPaid creates the ONE
// ticket under claimTicketCreation. Stripe redelivers events routinely, so the
// claim — with stale-recovery for a server that died mid-creation — is what
// keeps it single. Tested at the claim itself: the full path needs a live bot.
const { claimTicketCreation, releaseTicketCreationClaim, TICKET_CREATE_CLAIM_STALE_MS } =
  await import('../lib/orderTickets.js');

test('the ticket-creation claim has exactly one winner under concurrency', { skip }, async () => {
  const order = await makeOrder();
  const winners = (
    await Promise.all([
      claimTicketCreation(order._id),
      claimTicketCreation(order._id),
      claimTicketCreation(order._id),
      claimTicketCreation(order._id),
    ])
  ).filter(Boolean);
  assert.equal(winners.length, 1, 'exactly one delivery may create the ticket');
  // …and a fresh (non-stale) claim blocks every later redelivery
  assert.equal(await claimTicketCreation(order._id), null);
});

test('a released creation claim can be retaken by a redelivery', { skip }, async () => {
  const order = await makeOrder();
  assert.ok(await claimTicketCreation(order._id));
  await releaseTicketCreationClaim(order._id);
  assert.ok(await claimTicketCreation(order._id), 'released claim retaken');
});

test('a STALE creation claim is recovered instead of stranding the order', { skip }, async () => {
  const order = await makeOrder();
  // Server crashed right after claiming, 11 minutes ago
  await Order.updateOne(
    { _id: order._id },
    { $set: { ticketCreateClaimedAt: new Date(Date.now() - TICKET_CREATE_CLAIM_STALE_MS - 60000) } }
  );
  assert.ok(await claimTicketCreation(order._id), 'stale claim may be re-taken');
});

test('an order that already has a ticket channel can never be claimed again', { skip }, async () => {
  const order = await makeOrder({ discordTicketChannelId: '123456789' });
  assert.equal(await claimTicketCreation(order._id), null);
  // …even when the old claim looks stale
  await Order.updateOne(
    { _id: order._id },
    { $set: { ticketCreateClaimedAt: new Date(Date.now() - TICKET_CREATE_CLAIM_STALE_MS - 60000) } }
  );
  assert.equal(await claimTicketCreation(order._id), null);
});

test.after(async () => {
  await new Promise((r) => server.close(r));
  if (connected) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
