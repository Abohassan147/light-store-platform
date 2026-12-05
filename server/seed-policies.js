// Publishes the legal policies from data/defaultPolicies.js to the database.
//
//   node seed-policies.js            → insert missing policies only (v1)
//   node seed-policies.js --update   → also update existing policies whose
//                                      content differs, bumping the version
//                                      (same semantics as an admin-panel edit)
//
// Unlike seed.js, this touches nothing but SitePolicy records — no services,
// categories, settings, or admin accounts.
import 'dotenv/config';
import mongoose from 'mongoose';
import SitePolicy from './models/SitePolicy.js';
import { applyPolicyEdit } from './lib/policyVersions.js';
import defaultPolicies from './data/defaultPolicies.js';

const update = process.argv.includes('--update');

async function run() {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) {
    console.error('MONGO_URI is required in .env');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  console.log('MongoDB connected');

  for (const p of defaultPolicies) {
    const existing = await SitePolicy.findOne({ key: p.key });
    if (!existing) {
      await SitePolicy.create({ ...p, version: 1, isActive: true });
      console.log(`Policy created: ${p.key} (v1)`);
      continue;
    }
    if (!update) {
      console.log(`Policy already exists: ${p.key} (v${existing.version}) — skipped`);
      continue;
    }
    const contentChanged = existing.content !== p.content;
    if (!contentChanged && existing.title === p.title) {
      console.log(`Policy up to date: ${p.key} (v${existing.version})`);
      continue;
    }
    await applyPolicyEdit(existing, { title: p.title, content: p.content });
    console.log(`Policy updated: ${p.key} (now v${existing.version})`);
  }

  await mongoose.disconnect();
  console.log('Policy seeding complete ✔');
}

run().catch((err) => {
  console.error('Policy seeding failed:', err);
  process.exit(1);
});
