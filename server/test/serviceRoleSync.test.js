// Unit tests for the service→role sync planner (lib/serviceRoleSync.js).
// Pure: dry-run planning can never touch a database by construction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planServiceRoleSync } from '../lib/serviceRoleSync.js';

const services = [
  { _id: 's1', title: 'برمجة سكربتات FiveM', slug: 'fivem-scripts', categoryName: 'برمجة FiveM', discordRoleId: '' },
  { _id: 's2', title: 'تصميم وبرمجة مواقع احترافية', slug: 'professional-websites', categoryName: 'مواقع ويب', discordRoleId: '' },
  { _id: 's3', title: 'برمجة بوت ديسكورد مخصص', slug: 'custom-discord-bot', categoryName: 'بوتات ديسكورد', discordRoleId: '111' },
];

test('duplicate mapping titles are refused — never applied by title', () => {
  const plan = planServiceRoleSync(services, [
    { title: 'تصميم وبرمجة مواقع احترافية', roleId: 'A' },
    { title: 'تصميم وبرمجة مواقع احترافية', roleId: 'B' },
  ]);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.skipped.length, 2);
  for (const row of plan.skipped) {
    assert.equal(row.status, 'ambiguous');
    assert.match(row.reason, /مكرر/);
  }
  // The service itself stays untouched and is reported as unmapped
  assert.ok(plan.unmappedServices.some((s) => s.slug === 'professional-websites'));
});

test('an explicit slug pin resolves what a title cannot', () => {
  const plan = planServiceRoleSync(services, [
    { title: 'برمجة بوت ديسكورد', roleId: 'R9', slug: 'custom-discord-bot' },
  ]);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].serviceId, 's3');
  assert.equal(plan.updates[0].matchedBy, 'slug');
  assert.equal(plan.updates[0].currentRoleId, '111'); // Before is shown
  assert.equal(plan.updates[0].proposedRoleId, 'R9'); // After is shown
});

test('unique exact title matches; a rename-mismatch does not', () => {
  const plan = planServiceRoleSync(services, [
    { title: 'برمجة سكربتات FiveM', roleId: 'R1' },
    { title: 'برمجة سكربتات', roleId: 'R2' }, // prefix ≠ exact
  ]);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].serviceId, 's1');
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].status, 'not-found');
});

test('category+title disambiguates duplicate service titles', () => {
  const dupServices = [
    { _id: 'a', title: 'خدمة', slug: 'x1', categoryName: 'تصنيف-1', discordRoleId: '' },
    { _id: 'b', title: 'خدمة', slug: 'x2', categoryName: 'تصنيف-2', discordRoleId: '' },
  ];
  const plan = planServiceRoleSync(dupServices, [
    { title: 'خدمة', roleId: 'R1', category: 'تصنيف-1' },
  ]);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].serviceId, 'a');
  assert.equal(plan.updates[0].matchedBy, 'category+title');

  // Without a category the duplicate DB title is ambiguous
  const byTitle = planServiceRoleSync(dupServices, [{ title: 'خدمة', roleId: 'R1' }]);
  assert.equal(byTitle.updates.length, 0);
  assert.equal(byTitle.skipped[0].status, 'ambiguous');
});

test('re-running after apply is a no-op (idempotent)', () => {
  const applied = services.map((s) =>
    s._id === 's1' ? { ...s, discordRoleId: 'R1' } : s
  );
  const plan = planServiceRoleSync(applied, [{ title: 'برمجة سكربتات FiveM', roleId: 'R1' }]);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.unchanged.length, 1);
  assert.equal(plan.unchanged[0].status, 'no-change');
});

test('two mappings pinning the same service conflict instead of double-writing', () => {
  const plan = planServiceRoleSync(services, [
    { title: 'أي شيء', roleId: 'R1', slug: 'fivem-scripts' },
    { title: 'أي شيء آخر', roleId: 'R2', serviceId: 's1' },
  ]);
  assert.equal(plan.updates.length, 1);
  assert.ok(plan.skipped.some((r) => r.status === 'conflict'));
});

test('the planner never mutates its inputs (dry-run safety)', () => {
  const frozen = services.map((s) => Object.freeze({ ...s }));
  const before = JSON.stringify(frozen);
  planServiceRoleSync(frozen, [{ title: 'برمجة سكربتات FiveM', roleId: 'R1' }]);
  assert.equal(JSON.stringify(frozen), before);
});
