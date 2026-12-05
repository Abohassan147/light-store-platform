// Integration tests for the review pipeline: the verified-buyer gate
// (canUserReview), the unique {user, order, service} double-review lock, and
// recomputeServiceRating deriving the aggregates from APPROVED reviews only.
// Runs against a THROWAWAY local database and skips when MongoDB is absent.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Service from '../models/Service.js';
import Order from '../models/Order.js';
import ServiceReview from '../models/ServiceReview.js';
import { canUserReview, recomputeServiceRating, displayRating } from '../lib/ratings.js';

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI =
  process.env.TEST_MONGO_URI_REVIEWS || 'mongodb://127.0.0.1:27017/lightstore_test_reviews';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

if (connected) {
  await Promise.all([Service.deleteMany({}), Order.deleteMany({}), ServiceReview.deleteMany({})]);
  // The unique index IS the double-review lock under test — make sure it
  // exists before any assertion relies on it
  await ServiceReview.init();
}

let seq = 0;
const makeService = () =>
  Service.create({
    title: `خدمة مراجعات ${(seq += 1)}`,
    slug: `review-svc-${seq}`,
    shortDescription: 'وصف',
    category: new mongoose.Types.ObjectId(),
  });

const makeOrder = (service, userId, { status = 'delivered', legacyOnly = false } = {}) =>
  Order.create({
    orderNumber: `RV-${Date.now()}-${(seq += 1)}`,
    user: userId,
    service: service._id,
    serviceSnapshot: { title: service.title, slug: service.slug },
    status,
    // Legacy pre-cart orders carry no items[] — the gate must read the
    // top-level service field for those
    ...(legacyOnly
      ? {}
      : {
          items: [
            { service: service._id, serviceSnapshot: { title: service.title }, quantity: 1 },
          ],
          itemCount: 1,
          totalUnits: 1,
        }),
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
  });

test('non-buyers and unfinished orders are not eligible', { skip }, async () => {
  const service = await makeService();
  const buyer = new mongoose.Types.ObjectId();

  // No order at all
  assert.equal((await canUserReview({ userId: buyer, serviceId: service._id })).eligible, false);

  // Order exists but is still awaiting payment
  await makeOrder(service, buyer, { status: 'pending_payment' });
  assert.equal((await canUserReview({ userId: buyer, serviceId: service._id })).eligible, false);
});

test('a delivered order makes its buyer eligible, against that order', { skip }, async () => {
  const service = await makeService();
  const buyer = new mongoose.Types.ObjectId();
  const order = await makeOrder(service, buyer, { status: 'delivered' });

  const verdict = await canUserReview({ userId: buyer, serviceId: service._id });
  assert.equal(verdict.eligible, true);
  assert.equal(String(verdict.orderId), String(order._id));

  // Another customer with no purchase stays ineligible
  const stranger = new mongoose.Types.ObjectId();
  assert.equal((await canUserReview({ userId: stranger, serviceId: service._id })).eligible, false);
});

test('legacy pre-cart orders (no items[]) also prove the purchase', { skip }, async () => {
  const service = await makeService();
  const buyer = new mongoose.Types.ObjectId();
  await makeOrder(service, buyer, { status: 'completed', legacyOnly: true });
  assert.equal((await canUserReview({ userId: buyer, serviceId: service._id })).eligible, true);
});

test('the unique index blocks a second review for the same order', { skip }, async () => {
  const service = await makeService();
  const buyer = new mongoose.Types.ObjectId();
  const order = await makeOrder(service, buyer);

  await ServiceReview.create({
    service: service._id,
    user: buyer,
    order: order._id,
    rating: 5,
  });

  await assert.rejects(
    ServiceReview.create({ service: service._id, user: buyer, order: order._id, rating: 1 }),
    (err) => err.code === 11000
  );

  // ...and the reviewed order no longer grants eligibility
  assert.equal((await canUserReview({ userId: buyer, serviceId: service._id })).eligible, false);

  // A SECOND delivered order re-opens it (one review per purchase)
  const order2 = await makeOrder(service, buyer);
  const verdict = await canUserReview({ userId: buyer, serviceId: service._id });
  assert.equal(verdict.eligible, true);
  assert.equal(String(verdict.orderId), String(order2._id));
});

test('recompute counts approved reviews only, through the full moderation cycle', { skip }, async () => {
  const service = await makeService();
  const buyer = new mongoose.Types.ObjectId();
  const order = await makeOrder(service, buyer);
  const review = await ServiceReview.create({
    service: service._id,
    user: buyer,
    order: order._id,
    rating: 4,
    status: 'pending',
  });

  // Pending → invisible in the aggregates (and hence the storefront)
  await recomputeServiceRating(service._id);
  let fresh = await Service.findById(service._id);
  assert.equal(fresh.ratingCount, 0);
  assert.deepEqual(displayRating(fresh), { average: 0, count: 0 });

  // Approved → counted
  review.status = 'approved';
  await review.save();
  await recomputeServiceRating(service._id);
  fresh = await Service.findById(service._id);
  assert.equal(fresh.ratingCount, 1);
  assert.equal(fresh.ratingSum, 4);
  assert.deepEqual(displayRating(fresh), { average: 4, count: 1 });

  // Rejected later → removed from the aggregates again
  review.status = 'rejected';
  await review.save();
  await recomputeServiceRating(service._id);
  fresh = await Service.findById(service._id);
  assert.equal(fresh.ratingCount, 0);

  // Approve then DELETE → aggregates fall back to zero, not to stale values
  review.status = 'approved';
  await review.save();
  await recomputeServiceRating(service._id);
  await ServiceReview.deleteOne({ _id: review._id });
  await recomputeServiceRating(service._id);
  fresh = await Service.findById(service._id);
  assert.equal(fresh.ratingCount, 0);
  assert.equal(fresh.ratingSum, 0);
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
