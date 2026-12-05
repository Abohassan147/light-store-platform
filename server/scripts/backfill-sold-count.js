// Backfills every service's soldCount from the PAID orders that predate the
// sales counter, and stamps those orders' soldCounted lock so no later path
// can ever count them again.
//
//   node scripts/backfill-sold-count.js            (dry-run, default)
//   node scripts/backfill-sold-count.js --dry-run  (same)
//   node scripts/backfill-sold-count.js --apply
//
// Safe by construction (same discipline as audit-legacy-service-pricing.js):
//   - dry-run is the default; nothing is written without --apply.
//   - only orders with soldCounted != true are counted, and --apply flips
//     that lock on exactly the orders it counted — running the script twice
//     adds nothing the second time.
//   - soldCount is INCREMENTED ($inc), never overwritten: units already
//     counted live (by the webhook) are preserved, and soldCountBaseline
//     (the admin's marketing figure) is never touched.
//   - "paid" means paymentStatus paid/refunded or a post-payment status —
//     the same net a human would cast over historical data; quote orders
//     that were delivered without online payment count too (status-based).
import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Service from '../models/Service.js';
import { orderItems } from '../lib/orderItems.js';

const APPLY = process.argv.includes('--apply');

// An order that represents a real sale for counter purposes. Refunded orders
// still count — the item WAS sold (the storefront counter is "times bought",
// not net revenue); adjust here if that policy ever changes.
const SOLD_FILTER = {
  soldCounted: { $ne: true },
  $or: [
    { paymentStatus: { $in: ['paid', 'refunded'] } },
    { status: { $in: ['paid', 'in_progress', 'delivered', 'completed', 'refunded'] } },
  ],
};

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — aborting');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);

  const orders = await Order.find(SOLD_FILTER).select(
    'orderNumber items service serviceSnapshot quantity amount pricing status paymentStatus'
  );

  console.log(`\n${APPLY ? 'APPLY' : 'DRY-RUN'} — ${orders.length} uncounted sold order(s)\n`);

  // service id → units, via lib/orderItems.js so legacy single-service orders
  // (no items[]) and cart orders are read through the same rule
  const units = new Map();
  const countedOrderIds = [];
  for (const order of orders) {
    for (const item of orderItems(order)) {
      if (!item.service) continue;
      const id = String(item.service);
      units.set(id, (units.get(id) || 0) + Math.max(1, Number(item.quantity) || 1));
    }
    countedOrderIds.push(order._id);
  }

  const services = await Service.find({ _id: { $in: [...units.keys()] } }).select(
    'title slug soldCount'
  );
  const byId = new Map(services.map((s) => [String(s._id), s]));

  for (const [serviceId, sold] of units) {
    const service = byId.get(serviceId);
    const label = service ? `${service.title} (${service.slug})` : `خدمة محذوفة ${serviceId}`;
    console.log(`■ ${label}`);
    console.log(`  soldCount: ${service?.soldCount ?? '—'} → +${sold}`);
    if (APPLY && service) {
      await Service.updateOne({ _id: serviceId }, { $inc: { soldCount: sold } });
      console.log('  ✔ طُبّق');
    }
  }

  if (APPLY && countedOrderIds.length) {
    const res = await Order.updateMany(
      { _id: { $in: countedOrderIds }, soldCounted: { $ne: true } },
      { $set: { soldCounted: true } }
    );
    console.log(`\n✔ soldCounted stamped on ${res.modifiedCount} order(s)`);
  }

  console.log(
    `\nالخلاصة: ${units.size} خدمة عبر ${countedOrderIds.length} طلب${APPLY ? '' : ' — لا تعديلات (dry-run، أعد التشغيل مع --apply)'}\n`
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
