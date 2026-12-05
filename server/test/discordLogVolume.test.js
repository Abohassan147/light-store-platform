// Unit tests for the log VOLUME guards: identical-message dedupe, the
// per-channel budget, the suppression notes both of them attach, the
// duplicate-channel detector and the bundled role embed.
// These cover what the routing suite deliberately does not: how MUCH reaches
// Discord, not where it goes. Pure functions only — no Discord client.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  admitLog,
  logFingerprint,
  withVolumeNotes,
  volumeRule,
  VOLUME_RULES,
  findDuplicateLogChannels,
  buildRoleBundleEmbed,
  logRoleBundle,
  baseLogEmbed,
  COLORS,
  _resetLogVolume,
} from '../lib/discordLog.js';

const fresh = () => _resetLogVolume();

// ---------- fingerprints ----------

test('fingerprint ignores color, footer and timestamp — same text, same print', () => {
  fresh();
  const a = { embeds: [baseLogEmbed(COLORS.info, 'خطأ تقني').addFields({ name: 'x', value: 'y' })] };
  const b = { embeds: [baseLogEmbed(COLORS.error, 'خطأ تقني').addFields({ name: 'x', value: 'y' })] };
  assert.equal(logFingerprint(a), logFingerprint(b));
});

test('fingerprint separates messages that differ in any rendered text', () => {
  fresh();
  const one = logFingerprint({ content: 'الطلب LS-1' });
  const two = logFingerprint({ content: 'الطلب LS-2' });
  assert.notEqual(one, two);
  const titled = logFingerprint({ embeds: [baseLogEmbed(COLORS.info, 'أ')] });
  const other = logFingerprint({ embeds: [baseLogEmbed(COLORS.info, 'ب')] });
  assert.notEqual(titled, other);
});

test('fingerprint reads plain embed objects, not just builders', () => {
  fresh();
  const print = logFingerprint({ embeds: [{ title: 'ت', fields: [{ name: 'n', value: 'v' }] }] });
  assert.ok(print.includes('ت') && print.includes('v'));
});

// ---------- dedupe ----------

test('an identical message is delivered once per window and repeats are dropped', () => {
  fresh();
  const fp = 'same-line';
  assert.equal(admitLog('orders', fp, 0).allow, true);
  assert.equal(admitLog('orders', fp, 1_000).allow, false);
  assert.equal(admitLog('orders', fp, 30_000).allow, false);
});

test('suppressed repeats are reported — never silently swallowed', () => {
  fresh();
  const fp = 'flood';
  admitLog('orders', fp, 0);
  for (let i = 1; i <= 7; i += 1) admitLog('orders', fp, i * 1_000);
  const after = admitLog('orders', fp, 90_000);
  assert.equal(after.allow, true);
  assert.equal(after.notes.length, 1);
  assert.match(after.notes[0], /7/);
});

test('a burst that STOPS still gets reported on the next message of that kind', () => {
  fresh();
  admitLog('orders', 'noisy', 0);
  admitLog('orders', 'noisy', 500);
  admitLog('orders', 'noisy', 900);
  // different message, after the window — carries the stopped burst's tally
  const next = admitLog('orders', 'something-else', 120_000);
  assert.equal(next.allow, true);
  assert.equal(next.notes.length, 1);
  assert.match(next.notes[0], /2/);
});

test('different messages of the same kind never dedupe each other', () => {
  fresh();
  assert.equal(admitLog('orders', 'a', 0).allow, true);
  assert.equal(admitLog('orders', 'b', 10).allow, true);
  assert.equal(admitLog('orders', 'c', 20).allow, true);
});

test('the same text in two different kinds is two different messages', () => {
  fresh();
  assert.equal(admitLog('orders', 'shared', 0).allow, true);
  assert.equal(admitLog('payments', 'shared', 0).allow, true);
});

// ---------- budget ----------

test('security floods are capped and the drop count surfaces in the next window', () => {
  fresh();
  const rule = volumeRule('security');
  let allowed = 0;
  for (let i = 0; i < 60; i += 1) {
    if (admitLog('security', `attempt-${i}`, i).allow) allowed += 1;
  }
  assert.equal(allowed, rule.budgetMax);

  const nextWindow = admitLog('security', 'later', rule.budgetMs + 1);
  assert.equal(nextWindow.allow, true);
  assert.ok(nextWindow.notes.some((n) => /كُتمت/.test(n)));
});

test('business channels keep a far larger budget than the machine channels', () => {
  fresh();
  assert.ok(volumeRule('orders').budgetMax > volumeRule('security').budgetMax);
  assert.ok(volumeRule('payments').budgetMax > volumeRule('errors').budgetMax);
  // unknown kinds fall back to the generous default, never to a tight cap
  assert.equal(volumeRule('nope'), VOLUME_RULES.default);
});

test('the budget resets with its window instead of silencing the channel forever', () => {
  fresh();
  const rule = volumeRule('security');
  for (let i = 0; i < rule.budgetMax + 5; i += 1) admitLog('security', `x-${i}`, i);
  assert.equal(admitLog('security', 'blocked', 100).allow, false);
  assert.equal(admitLog('security', 'after-reset', rule.budgetMs + 100).allow, true);
});

test('admitLog never throws and defaults to delivering the message', () => {
  fresh();
  assert.equal(admitLog('orders', undefined, 0).allow, true);
  assert.doesNotThrow(() => admitLog(null, null, 0));
});

// ---------- notes rendering ----------

test('notes ride as subtext above the real content, never as a separate message', () => {
  fresh();
  const out = withVolumeNotes({ content: 'الطلب LS-1' }, ['🔁 كُتمت 3 رسائل']);
  assert.match(out.content, /^-# 🔁 كُتمت 3 رسائل\nالطلب LS-1$/);
});

test('notes are dropped rather than truncating the message past Discord limits', () => {
  fresh();
  const long = 'ط'.repeat(1995);
  const out = withVolumeNotes({ content: long }, ['🔁 كُتمت 3 رسائل']);
  assert.equal(out.content, long);
});

test('no notes means the payload is passed through untouched', () => {
  fresh();
  const payload = { content: 'x', embeds: [] };
  assert.equal(withVolumeNotes(payload, []), payload);
});

// ---------- duplicate channel detection ----------

test('two log kinds sharing one channel are reported as a duplicate', () => {
  const duplicates = findDuplicateLogChannels({
    DISCORD_ORDERS_LOG_CHANNEL_ID: '999',
    DISCORD_ADMIN_ACTIONS_LOG_CHANNEL_ID: '999',
    DISCORD_PAYMENT_LOG_CHANNEL_ID: '111',
  });
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].channelId, '999');
  assert.deepEqual(duplicates[0].kinds.sort(), ['admin', 'orders']);
});

test('distinct channels — and unset ones — report no duplicates', () => {
  assert.deepEqual(
    findDuplicateLogChannels({
      DISCORD_ORDERS_LOG_CHANNEL_ID: '1',
      DISCORD_PAYMENT_LOG_CHANNEL_ID: '2',
    }),
    []
  );
  // several kinds left empty must never count as "all sharing the empty channel"
  assert.deepEqual(findDuplicateLogChannels({}), []);
});

// ---------- bundled role embed ----------

const bundleOrder = {
  _id: '665f00000000000000000009',
  orderNumber: 'LS-2026-000042',
  serviceSnapshot: { title: 'تصميم هوية' },
};

test('one embed carries every role of a sync instead of one embed per role', () => {
  const embed = buildRoleBundleEmbed({
    title: '🎖️ رتب ما بعد الدفع',
    order: bundleOrder,
    discordUserId: '777',
    trigger: 'تلقائي (بعد الدفع)',
    entries: [
      { label: 'Customer', roleId: '10', action: 'added', ok: true },
      { label: 'Paid Customer', roleId: '11', action: 'added', ok: true },
      { label: 'Pending Order', roleId: '12', action: 'removed', ok: true },
    ],
  });
  const json = embed.toJSON();
  const changes = json.fields.find((f) => f.name.startsWith('التغييرات'));
  assert.match(changes.name, /3/);
  assert.match(changes.value, /Customer/);
  assert.match(changes.value, /Pending Order/);
  assert.match(changes.value, /<@&12>/);
  // added vs removed must be visually distinct
  assert.ok(changes.value.includes('➕') && changes.value.includes('➖'));
});

test('a repeated explanation is shown once, not once per role', () => {
  const embed = buildRoleBundleEmbed({
    title: 't',
    order: bundleOrder,
    entries: [
      { label: 'A', roleId: '1', action: 'added', ok: true, detail: 'الطلبات المدفوعة: 3' },
      { label: 'B', roleId: '2', action: 'removed', ok: true, detail: 'الطلبات المدفوعة: 3' },
    ],
  });
  const details = embed.toJSON().fields.find((f) => f.name === 'التفاصيل');
  assert.equal(details.value, 'الطلبات المدفوعة: 3');
});

test('any failed role turns the whole bundle into a warning', () => {
  const ok = buildRoleBundleEmbed({ title: 't', entries: [{ label: 'A', action: 'added', ok: true }] });
  const bad = buildRoleBundleEmbed({ title: 't', entries: [{ label: 'A', action: 'added', ok: false }] });
  assert.equal(ok.toJSON().color, COLORS.success);
  assert.equal(bad.toJSON().color, COLORS.warn);
  assert.match(bad.toJSON().fields.find((f) => f.name.startsWith('التغييرات')).value, /⚠️/);
});

test('a sync that changed nothing sends no message at all', async () => {
  assert.equal(await logRoleBundle({ title: 't', entries: [] }), false);
  assert.equal(await logRoleBundle({ title: 't' }), false);
});
