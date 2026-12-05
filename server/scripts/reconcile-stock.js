// Recomputes every stock-enabled service's stockReserved from the
// reservations that are ACTUALLY still live (not released, not committed,
// not past their expiry) and repairs any drift — e.g. a process crash
// between the atomic reserve and Order.create, or a partially-failed
// release. Manual safety net; the runtime paths are self-healing for
// everything they can see.
//
//   node scripts/reconcile-stock.js            (dry-run, default)
//   node scripts/reconcile-stock.js --dry-run  (same)
//   node scripts/reconcile-stock.js --apply
//
// Safe by construction:
//   - dry-run is the default; nothing is written without --apply.
//   - only stockReserved is ever corrected — stockQuantity, soldCount and
//     every order document stay untouched.
//   - the write is guarded ($set only when the stored value still equals the
//     drifted one), so a reservation landing mid-script is never clobbered.
import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Service from '../models/Service.js';

const APPLY = process.argv.includes('--apply');

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — aborting');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);

  const now = new Date();

  // Truth: units held by reservations that are still live right now.
  // Expired-but-unreleased ones are excluded — the sweeper will release them,
  // and counting them here would just re-create the drift a minute later.
  const liveLines = await Order.aggregate([
    {
      $match: {
        'stockReservation.released': false,
        'stockReservation.committed': false,
        'stockReservation.expiresAt': { $gt: now },
      },
    },
    { $unwind: '$stockReservation.lines' },
    {
      $group: {
        _id: '$stockReservation.lines.service',
        reserved: { $sum: '$stockReservation.lines.quantity' },
      },
    },
  ]);
  const trueReserved = new Map(liveLines.map((l) => [String(l._id), l.reserved]));

  const services = await Service.find({ stockEnabled: true }).select(
    'title slug stockQuantity stockReserved'
  );

  console.log(
    `\n${APPLY ? 'APPLY' : 'DRY-RUN'} — reconciling ${services.length} stock-enabled service(s)\n`
  );

  let clean = 0;
  let drifted = 0;
  for (const service of services) {
    const stored = Math.max(0, Number(service.stockReserved) || 0);
    const actual = trueReserved.get(String(service._id)) || 0;
    if (stored === actual) {
      clean += 1;
      continue;
    }
    drifted += 1;
    console.log(`■ ${service.title} (${service.slug})`);
    console.log(`  stockReserved: ${stored} → ${actual}  (stockQuantity: ${service.stockQuantity})`);
    if (APPLY) {
      // Guarded on the drifted value: a reservation/release racing this
      // script simply makes the write a no-op instead of clobbering it
      const res = await Service.updateOne(
        { _id: service._id, stockReserved: stored },
        { $set: { stockReserved: actual } }
      );
      console.log(res.modifiedCount === 1 ? '  ✔ طُبّق' : '  ↷ تغيّرت القيمة أثناء التشغيل — أعد السكربت');
    }
  }

  console.log(
    `\nالخلاصة: ${clean} سليمة · ${drifted} منحرفة${APPLY ? '' : drifted ? ' — لا تعديلات (dry-run، أعد التشغيل مع --apply)' : ''}\n`
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Reconcile failed:', err);
  process.exit(1);
});
