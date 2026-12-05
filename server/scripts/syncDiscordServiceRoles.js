// Syncs Service.discordRoleId from data/serviceRoleMap.json.
//
//   node scripts/syncDiscordServiceRoles.js            (dry-run, default)
//   node scripts/syncDiscordServiceRoles.js --dry-run  (same)
//   node scripts/syncDiscordServiceRoles.js --apply    (writes discordRoleId ONLY)
//
// Safe by construction: ambiguous/unmatched mappings are never applied,
// discordRoleId is the only field ever written, re-running is a no-op once
// everything says "no-change". Role membership for OLD orders is unaffected:
// new orders snapshot the role id at creation (serviceSnapshot.discordRoleId).
import 'dotenv/config';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import mongoose from 'mongoose';
import Service from '../models/Service.js';
import Category from '../models/Category.js';
import { planServiceRoleSync } from '../lib/serviceRoleSync.js';

const APPLY = process.argv.includes('--apply');

const here = path.dirname(fileURLToPath(import.meta.url));
const mapFile = path.join(here, '..', 'data', 'serviceRoleMap.json');

function pad(value, width) {
  const s = String(value ?? '');
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — aborting');
    process.exit(1);
  }
  const { mappings } = JSON.parse(readFileSync(mapFile, 'utf8'));
  await mongoose.connect(process.env.MONGO_URI);

  const [services, categories] = await Promise.all([
    Service.find().select('title slug category discordRoleId').lean(),
    Category.find().select('name').lean(),
  ]);
  const catNames = Object.fromEntries(categories.map((c) => [String(c._id), c.name]));
  const enriched = services.map((s) => ({
    ...s,
    categoryName: catNames[String(s.category)] || '',
  }));

  const plan = planServiceRoleSync(enriched, mappings);

  console.log(`\nMode: ${APPLY ? 'APPLY (writing discordRoleId)' : 'DRY-RUN (no writes)'}\n`);
  console.log(
    pad('status', 12), pad('matched-by', 16), pad('service', 40),
    pad('before', 20), pad('after', 20), 'note'
  );
  for (const r of plan.rows) {
    console.log(
      pad(r.status, 12),
      pad(r.matchedBy || '—', 16),
      pad(r.serviceTitle || r.mappingTitle, 40),
      pad(r.currentRoleId ?? '—', 20),
      pad(r.status === 'update' || r.status === 'no-change' ? r.proposedRoleId : '—', 20),
      r.reason || ''
    );
  }
  if (plan.unmappedServices.length) {
    console.log('\nServices with no mapping entry (untouched):');
    for (const s of plan.unmappedServices) {
      console.log(`  • ${s.serviceTitle} (${s.slug}) — current role: ${s.currentRoleId || 'none'}`);
    }
  }

  console.log(
    `\nSummary: ${plan.updates.length} to update, ${plan.unchanged.length} already correct, ` +
      `${plan.skipped.length} skipped (ambiguous/not-found), ${plan.unmappedServices.length} services unmapped`
  );

  if (APPLY && plan.updates.length) {
    for (const u of plan.updates) {
      await Service.updateOne({ _id: u.serviceId }, { $set: { discordRoleId: u.proposedRoleId } });
      console.log(`applied: ${u.serviceTitle} → ${u.proposedRoleId}`);
    }
    console.log(`\nApplied ${plan.updates.length} update(s). Re-run without --apply to verify.`);
  } else if (!APPLY && plan.updates.length) {
    console.log('\nDry-run only — nothing was written. Re-run with --apply to write these changes.');
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('sync failed:', err.message);
  process.exit(1);
});
