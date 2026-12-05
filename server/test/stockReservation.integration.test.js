// Integration tests for the atomic stock lifecycle (lib/stock.js):
// reserve → release/commit, the race for the last unit, idempotency of every
// transition, the expired-reservation re-take at payment time, the oversell
// flag, and the reservation sweeper. Runs against a THROWAWAY local database
// and skips cleanly when MongoDB is not reachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Service from '../models/Service.js';
import Order from '../models/Order.js';
import {
  reserveStock,
  releaseOrderStock,
  releaseReservedLines,
  commitOrderStock,
  recordSoldCount,
  availableStock,
} from '../lib/stock.js';
import { sweepExpiredReservations } from '../lib/orderExpiry.js';

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI =
  process.env.TEST_MONGO_URI_STOCK || 'mongodb://127.0.0.1:27017/lightstore_test_stock';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

if (connected) {
  await Service.deleteMany({});
  await Order.deleteMany({});
}

let seq = 0;
const makeService = (over = {}) =>
  Service.create({
    title: `خدمة مخزون ${(seq += 1)}`,
    slug: `stock-svc-${seq}`,
    shortDescription: 'وصف',
    category: new mongoose.Types.ObjectId(),
    stockEnabled: true,
    stockQuantity: 5,
    ...over,
  });

const makeOrder = (service, quantity, reservationOver = {}) =>
  Order.create({
    orderNumber: `ST-${Date.now()}-${(seq += 1)}`,
    user: new mongoose.Types.ObjectId(),
    service: service._id,
    serviceSnapshot: { title: service.title, slug: service.slug },
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    items: [
      {
        service: service._id,
        serviceSnapshot: { title: service.title, slug: service.slug },
        quantity,
      },
    ],
    itemCount: 1,
    totalUnits: quantity,
    stockReservation: {
      lines: [{ service: service._id, quantity }],
      reservedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      released: false,
      committed: false,
      ...reservationOver,
    },
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
  });

const freshCounters = async (service) =>
  Service.findById(service._id).select('stockQuantity stockReserved soldCount');

test('two concurrent reservations for the last unit — exactly one wins', { skip }, async () => {
  const service = await makeService({ stockQuantity: 1 });
  const [a, b] = await Promise.all([
    reserveStock([{ service, quantity: 1 }]),
    reserveStock([{ service, quantity: 1 }]),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1, 'exactly one reservation must succeed');
  const after = await freshCounters(service);
  assert.equal(after.stockReserved, 1, 'the loser must not leave a phantom hold');
  assert.equal(availableStock({ stockEnabled: true, ...after.toObject() }), 0);
});

test('a failed multi-line reserve compensates the lines already taken', { skip }, async () => {
  const plenty = await makeService({ stockQuantity: 10 });
  const soldOut = await makeService({ stockQuantity: 0 });
  const res = await reserveStock([
    { service: plenty, quantity: 2 },
    { service: soldOut, quantity: 1 },
  ]);
  assert.equal(res.ok, false);
  assert.match(res.message, /نفدت/);
  const after = await freshCounters(plenty);
  assert.equal(after.stockReserved, 0, 'the successful first line must be rolled back');
});

test('untracked lines reserve nothing and never block', { skip }, async () => {
  const untracked = await makeService({ stockEnabled: false, stockQuantity: 0 });
  const res = await reserveStock([{ service: untracked, quantity: 25 }]);
  assert.equal(res.ok, true);
  assert.equal(res.lines.length, 0, 'no reservation lines for an untracked service');
});

test('releaseOrderStock returns the exact units, exactly once', { skip }, async () => {
  const service = await makeService({ stockQuantity: 5 });
  await reserveStock([{ service, quantity: 3 }]);
  const order = await makeOrder(service, 3);

  assert.equal(await releaseOrderStock(order), true);
  let after = await freshCounters(service);
  assert.equal(after.stockReserved, 0);
  assert.equal(after.stockQuantity, 5, 'release never touches the sold quantity');

  // Idempotency: the second caller loses the atomic claim and frees nothing
  assert.equal(await releaseOrderStock(order), false);
  after = await freshCounters(service);
  assert.equal(after.stockReserved, 0, 'no double release, reserved stays at zero');
});

test('commit converts a held reservation into a sale', { skip }, async () => {
  const service = await makeService({ stockQuantity: 5 });
  await reserveStock([{ service, quantity: 2 }]);
  const order = await makeOrder(service, 2);

  const res = await commitOrderStock(order);
  assert.equal(res.committed, true);
  assert.equal(res.oversoldLines.length, 0);
  const after = await freshCounters(service);
  assert.equal(after.stockQuantity, 3);
  assert.equal(after.stockReserved, 0);

  // Duplicate webhook delivery: the claim is gone, nothing moves again
  const again = await commitOrderStock(order);
  assert.equal(again.committed, false);
  const after2 = await freshCounters(service);
  assert.equal(after2.stockQuantity, 3);
});

test('commit after the reservation expired re-takes fresh units atomically', { skip }, async () => {
  const service = await makeService({ stockQuantity: 4 });
  // Reservation already released by the sweeper; units are back on sale
  const order = await makeOrder(service, 3, { released: true, releasedAt: new Date() });

  const res = await commitOrderStock(order);
  assert.equal(res.committed, true);
  assert.equal(res.oversoldLines.length, 0);
  const after = await freshCounters(service);
  assert.equal(after.stockQuantity, 1);
  assert.equal(after.stockReserved, 0, 'the re-take path never touches reserved');
});

test('oversell: expired + units gone → flagged, stock never below zero', { skip }, async () => {
  const service = await makeService({ stockQuantity: 1 });
  const order = await makeOrder(service, 3, { released: true, releasedAt: new Date() });

  const res = await commitOrderStock(order);
  assert.equal(res.committed, true, 'the claim is still consumed (idempotency)');
  assert.equal(res.oversoldLines.length, 1, 'the caller must be told to flag the order');
  const after = await freshCounters(service);
  assert.equal(after.stockQuantity, 1, 'never partially decremented below the line quantity');
  assert.ok(after.stockQuantity >= 0);
});

test('sweepExpiredReservations frees the expired, spares the fresh and the committed', { skip }, async () => {
  const service = await makeService({ stockQuantity: 10 });
  await reserveStock([{ service, quantity: 1 }]); // for expired
  await reserveStock([{ service, quantity: 2 }]); // for fresh
  await reserveStock([{ service, quantity: 4 }]); // for committed
  const expired = await makeOrder(service, 1, { expiresAt: new Date(Date.now() - 1000) });
  await makeOrder(service, 2); // fresh, expires in an hour
  await makeOrder(service, 4, { committed: true, committedAt: new Date() });

  const released = await sweepExpiredReservations(new Date());
  assert.equal(released, 1, 'only the expired reservation is released');

  const after = await freshCounters(service);
  assert.equal(after.stockReserved, 6, 'fresh (2) and committed (4) holds stay');
  const swept = await Order.findById(expired._id).select('stockReservation');
  assert.equal(swept.stockReservation.released, true);

  // Second sweep finds nothing — the partial index/filters exclude it now
  assert.equal(await sweepExpiredReservations(new Date()), 0);
});

test('releaseReservedLines compensates orphaned pre-order reservations', { skip }, async () => {
  const service = await makeService({ stockQuantity: 5 });
  const res = await reserveStock([{ service, quantity: 2 }]);
  await releaseReservedLines(res.lines);
  const after = await freshCounters(service);
  assert.equal(after.stockReserved, 0);
});

test('recordSoldCount counts every line once, tracked or not', { skip }, async () => {
  const tracked = await makeService({ stockQuantity: 5 });
  const untracked = await makeService({ stockEnabled: false });
  const order = await Order.create({
    orderNumber: `ST-${Date.now()}-${(seq += 1)}`,
    user: new mongoose.Types.ObjectId(),
    service: tracked._id,
    serviceSnapshot: { title: tracked.title },
    status: 'paid',
    paymentStatus: 'paid',
    items: [
      { service: tracked._id, serviceSnapshot: { title: tracked.title }, quantity: 2 },
      { service: untracked._id, serviceSnapshot: { title: untracked.title }, quantity: 3 },
    ],
    itemCount: 2,
    totalUnits: 5,
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
  });

  assert.equal(await recordSoldCount(order), true);
  assert.equal((await freshCounters(tracked)).soldCount, 2);
  assert.equal((await freshCounters(untracked)).soldCount, 3);

  // The soldCounted lock: a duplicate delivery adds nothing
  assert.equal(await recordSoldCount(order), false);
  assert.equal((await freshCounters(tracked)).soldCount, 2);
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
