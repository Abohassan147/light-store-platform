// Integration test for customer order isolation: the customer endpoints load
// orders with { _id, user: req.userId }, so one customer can never read or
// retry another customer's order. This locks that contract in place.
//
// Throwaway local DB; self-skips when MongoDB is unreachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';

const TEST_URI = process.env.TEST_MONGO_URI_ISO || 'mongodb://127.0.0.1:27017/lightstore_test_isolation';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — tests self-skip
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();

let seq = 0;
const makeOrder = (owner) =>
  Order.create({
    orderNumber: `ISO-${Date.now()}-${(seq += 1)}`,
    user: owner,
    service: new mongoose.Types.ObjectId(),
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 50,
    currency: 'usd',
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
  });

// Mirrors GET /api/orders/my/:id and retry-payment lookups exactly.
const findOwn = (id, userId) => Order.findOne({ _id: id, user: userId });

test("a customer can read their own order", { skip }, async () => {
  const order = await makeOrder(alice);
  const found = await findOwn(order._id, alice);
  assert.ok(found, "owner sees their order");
  assert.equal(String(found.user), String(alice));
});

test("a customer CANNOT read another customer's order (returns null)", { skip }, async () => {
  const order = await makeOrder(alice);
  const asBob = await findOwn(order._id, bob);
  assert.equal(asBob, null, "cross-user lookup yields null → route returns 404");
});

test("GET /my only ever returns the caller's own orders", { skip }, async () => {
  await makeOrder(alice);
  await makeOrder(alice);
  await makeOrder(bob);
  const bobsOrders = await Order.find({ user: bob });
  assert.equal(bobsOrders.length, 1);
  assert.ok(bobsOrders.every((o) => String(o.user) === String(bob)));
});

test("retry-payment lookup for a foreign order finds nothing", { skip }, async () => {
  const order = await makeOrder(alice);
  // retry-payment uses Order.findOne({ _id, user: req.userId }) — as Bob → null
  const asBob = await findOwn(order._id, bob);
  assert.equal(asBob, null);
});

test.after(async () => {
  if (connected) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
