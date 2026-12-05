import Service from '../models/Service.js';
import ServiceReview from '../models/ServiceReview.js';
import Order from '../models/Order.js';

/* Rating logic. Two different answers to "what is this service rated?" on
   purpose:

   displayRating — the STOREFRONT number: real approved reviews blended with
   the admin-entered baseline credit (pre-system reputation). Marketing
   display only.

   schemaRating — the STRUCTURED-DATA number: real approved reviews and
   nothing else, null when there are none. lib/seo.js states the rule — the
   JSON-LD never invents a price or a rating — and a baseline credit IS an
   invented rating as far as Google is concerned; putting it in
   aggregateRating risks a manual penalty. Keep these two separate forever. */

const round1 = (n) => Math.round(n * 10) / 10;

// Blended { average, count } for the UI. count 0 → the storefront renders no
// stars at all (never "0 stars").
export function displayRating(service) {
  const sum = Math.max(0, Number(service?.ratingSum) || 0);
  const count = Math.max(0, Math.trunc(Number(service?.ratingCount) || 0));
  const baselineAverage = Math.min(5, Math.max(0, Number(service?.baselineRatingAverage) || 0));
  // A baseline count without an average would drag the blend toward zero —
  // both fields have to be set for the credit to exist
  const baselineCount =
    baselineAverage > 0 ? Math.max(0, Math.trunc(Number(service?.baselineRatingCount) || 0)) : 0;
  const totalCount = count + baselineCount;
  if (totalCount <= 0) return { average: 0, count: 0 };
  const average = (sum + baselineAverage * baselineCount) / totalCount;
  return { average: round1(Math.min(5, Math.max(0, average))), count: totalCount };
}

// Real reviews only, for JSON-LD. null when there are none — the schema then
// simply carries no aggregateRating, exactly like a service with no price.
export function schemaRating(service) {
  const count = Math.max(0, Math.trunc(Number(service?.ratingCount) || 0));
  if (count <= 0) return null;
  const sum = Math.max(0, Number(service?.ratingSum) || 0);
  return { average: round1(Math.min(5, Math.max(1, sum / count))), count };
}

// Re-derives a service's aggregates from its APPROVED reviews. Called after
// every moderation action (approve/reject/delete) — recomputing from the
// source documents instead of incrementally patching means the aggregates
// can never drift, whatever sequence of moderation decisions happened.
export async function recomputeServiceRating(serviceId) {
  const [agg] = await ServiceReview.aggregate([
    { $match: { service: serviceId, status: 'approved' } },
    { $group: { _id: null, ratingSum: { $sum: '$rating' }, ratingCount: { $sum: 1 } } },
  ]);
  const ratingSum = agg?.ratingSum || 0;
  const ratingCount = agg?.ratingCount || 0;
  await Service.updateOne({ _id: serviceId }, { $set: { ratingSum, ratingCount } });
  return { ratingSum, ratingCount };
}

// Verified-buyer gate: may this user review this service, and against which
// order? Eligible = owns a delivered/completed order containing the service
// (items.service for cart orders, the legacy top-level field for old ones)
// that has no review yet. Newest unreviewed order wins.
export async function canUserReview({ userId, serviceId }) {
  const orders = await Order.find({
    user: userId,
    status: { $in: ['delivered', 'completed'] },
    $or: [{ 'items.service': serviceId }, { service: serviceId }],
  })
    .select('_id')
    .sort({ createdAt: -1 });
  if (!orders.length) return { eligible: false, orderId: null };

  const reviewed = await ServiceReview.find({
    user: userId,
    service: serviceId,
    order: { $in: orders.map((o) => o._id) },
  }).select('order');
  const used = new Set(reviewed.map((r) => String(r.order)));
  const free = orders.find((o) => !used.has(String(o._id)));
  return free ? { eligible: true, orderId: free._id } : { eligible: false, orderId: null };
}
