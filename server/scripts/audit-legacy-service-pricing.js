// Audits every service against the pricing model (fixed / starts_from / quote)
// and reports incoherent legacy data.
//
//   node scripts/audit-legacy-service-pricing.js            (dry-run, default)
//   node scripts/audit-legacy-service-pricing.js --dry-run  (same)
//   node scripts/audit-legacy-service-pricing.js --apply    (safe fixes ONLY)
//
// Safe by construction:
//   - dry-run is the default; nothing is written without --apply.
//   - even with --apply, the ONLY changes ever made are disabling flags that
//     the pricing rules forbid: allowOnlinePayment / discount.enabled on a
//     non-fixed service, and clearing the dead priceAmount of quote services.
//   - the legacy free-text `price` is NEVER parsed into a number.
//   - orders and their serviceSnapshot are NEVER touched — locked prices,
//     coupons, Stripe sessions and Discord state stay exactly as they are.
//   - services that need a real pricing decision (fixed/starts_from without a
//     numeric amount) are always left for the admin to fix from the panel.
import 'dotenv/config';
import mongoose from 'mongoose';
import Service from '../models/Service.js';
import { MIN_PAYABLE_AMOUNT } from '../lib/pricing.js';

const APPLY = process.argv.includes('--apply');

// One line per service issue: what is wrong + the proposed/applied change
function auditService(s) {
  const issues = [];
  const fixes = {}; // $set payload — only safe disables, never new prices
  const amount = Number(s.priceAmount) || 0;

  if (s.allowOnlinePayment && s.priceType !== 'fixed') {
    issues.push('دفع إلكتروني مفعّل لنوع غير السعر الثابت');
    fixes.allowOnlinePayment = false;
  }
  if (s.discount?.enabled && s.priceType !== 'fixed') {
    issues.push('تخفيض مفعّل لنوع غير السعر الثابت');
    fixes['discount.enabled'] = false;
  }
  if (s.priceType === 'quote' && amount > 0) {
    issues.push(`خدمة عرض سعر تحمل مبلغاً رقمياً خاملاً (${amount}) لا يُعرض ولا يُستخدم`);
    fixes.priceAmount = 0;
  }
  if (s.priceType !== 'quote' && !(amount > 0)) {
    // Needs a human pricing decision — reported, never auto-fixed
    issues.push(
      `بلا مبلغ رقمي — تعرض النص القديم «${s.price || ''}» وغير قابلة للدفع (قرار يدوي من لوحة الأدمن)`
    );
  }
  if (
    s.priceType === 'fixed' &&
    s.allowOnlinePayment &&
    amount > 0 &&
    amount < MIN_PAYABLE_AMOUNT
  ) {
    // Below the Stripe floor — the admin must pick a real price, not the script
    issues.push(`السعر (${amount}) أقل من الحد الأدنى للدفع (${MIN_PAYABLE_AMOUNT}) — قرار يدوي`);
  }
  return { issues, fixes };
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — aborting');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);

  const services = await Service.find()
    .select('title slug price priceType priceAmount allowOnlinePayment discount available')
    .sort({ sortOrder: 1 })
    .lean();

  console.log(`\n${APPLY ? 'APPLY' : 'DRY-RUN'} — auditing ${services.length} services\n`);

  let clean = 0;
  let fixed = 0;
  let manual = 0;
  for (const s of services) {
    const { issues, fixes } = auditService(s);
    if (!issues.length) {
      clean += 1;
      continue;
    }
    console.log(`■ ${s.title}`);
    console.log(`  id: ${s._id}  slug: ${s.slug}`);
    console.log(
      `  price: «${s.price || ''}»  priceType: ${s.priceType}  priceAmount: ${s.priceAmount}` +
        `  allowOnlinePayment: ${!!s.allowOnlinePayment}  discount: ${s.discount?.enabled ? 'مفعّل' : 'معطّل'}`
    );
    for (const issue of issues) console.log(`  ⚠ ${issue}`);

    const fixKeys = Object.keys(fixes);
    if (fixKeys.length) {
      const label = fixKeys.map((k) => `${k} → ${JSON.stringify(fixes[k])}`).join(' · ');
      if (APPLY) {
        await Service.updateOne({ _id: s._id }, { $set: fixes });
        console.log(`  ✔ طُبّق: ${label}`);
        fixed += 1;
      } else {
        console.log(`  ← مقترح (--apply): ${label}`);
      }
    }
    if (issues.length > fixKeys.length || !fixKeys.length) manual += 1;
    console.log('');
  }

  console.log(
    `الخلاصة: ${clean} سليمة · ${APPLY ? `${fixed} أُصلحت آلياً` : 'لا تعديلات (dry-run)'} · ${manual} تحتاج قراراً يدوياً من لوحة الأدمن`
  );
  console.log('الطلبات القديمة و serviceSnapshot لم ولن تُمس من هذا السكربت.\n');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
