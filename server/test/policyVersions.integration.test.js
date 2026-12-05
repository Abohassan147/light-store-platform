// Integration tests for the policy-version archive: every content edit must
// preserve the outgoing text in SitePolicyVersion so consents recorded
// against old version numbers stay provable. Runs against a THROWAWAY local
// database (lightstore_test) and skips cleanly when MongoDB is not reachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import SitePolicy from '../models/SitePolicy.js';
import SitePolicyVersion from '../models/SitePolicyVersion.js';
import { applyPolicyEdit, archiveSupersededPolicy } from '../lib/policyVersions.js';

const TEST_URI = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/lightstore_test';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}

const skip = !connected && 'MongoDB not reachable — integration tests skipped';

if (connected) {
  await SitePolicy.deleteMany({ key: 'terms' });
  await SitePolicyVersion.deleteMany({ key: 'terms' });
}

test('content edit archives the outgoing text and bumps the version', { skip }, async () => {
  const policy = await SitePolicy.create({
    key: 'terms',
    title: 'Terms v1 title',
    content: 'v1 content',
    version: 1,
  });

  const changed = await applyPolicyEdit(policy, { title: 'Terms v2 title', content: 'v2 content' });

  assert.equal(changed, true);
  assert.equal(policy.version, 2);
  assert.equal(policy.content, 'v2 content');

  const archived = await SitePolicyVersion.findOne({ key: 'terms', version: 1 });
  assert.ok(archived, 'v1 must be archived');
  assert.equal(archived.content, 'v1 content');
  assert.equal(archived.title, 'Terms v1 title');
  assert.ok(archived.supersededAt instanceof Date);
});

test('title-only edit bumps nothing and archives nothing', { skip }, async () => {
  const policy = await SitePolicy.findOne({ key: 'terms' });
  const changed = await applyPolicyEdit(policy, { title: 'Renamed', content: policy.content });

  assert.equal(changed, false);
  assert.equal(policy.version, 2);
  assert.equal(await SitePolicyVersion.countDocuments({ key: 'terms' }), 1);
});

test('second content edit archives v2 alongside v1', { skip }, async () => {
  const policy = await SitePolicy.findOne({ key: 'terms' });
  await applyPolicyEdit(policy, { title: policy.title, content: 'v3 content' });

  assert.equal(policy.version, 3);
  const versions = await SitePolicyVersion.find({ key: 'terms' }).sort({ version: 1 });
  assert.deepEqual(
    versions.map((v) => [v.version, v.content]),
    [
      [1, 'v1 content'],
      [2, 'v2 content'],
    ]
  );
});

test('re-archiving the same (key, version) is a no-op, never a duplicate or overwrite', { skip }, async () => {
  const policy = await SitePolicy.findOne({ key: 'terms' });
  // Simulate a partially-failed earlier edit retrying: archive the live v3,
  // twice, with a mutated title in between.
  await archiveSupersededPolicy(policy);
  policy.title = 'Mutated after first archive';
  await archiveSupersededPolicy(policy);

  const rows = await SitePolicyVersion.find({ key: 'terms', version: 3 });
  assert.equal(rows.length, 1);
  // $setOnInsert semantics: the first snapshot wins
  assert.notEqual(rows[0].title, 'Mutated after first archive');
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
