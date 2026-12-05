// Unit tests for the in-site chat pure logic (lib/chat.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldNotifyAdmins, cleanMessageBody, MESSAGE_MAX_LEN } from '../lib/chat.js';

const MIN = 60 * 1000;

test('first customer message always notifies', () => {
  assert.equal(shouldNotifyAdmins({ adminNotifiedAt: null }), true);
  assert.equal(shouldNotifyAdmins({}), true);
});

test('a second message right after a notification stays quiet (throttle)', () => {
  const now = Date.now();
  const conv = { adminNotifiedAt: new Date(now - MIN), adminLastReadAt: null };
  assert.equal(shouldNotifyAdmins(conv, now), false);
});

test('once an admin READ the thread, the next message notifies again', () => {
  const now = Date.now();
  const conv = {
    adminNotifiedAt: new Date(now - 5 * MIN),
    adminLastReadAt: new Date(now - 2 * MIN), // read AFTER the notification
  };
  assert.equal(shouldNotifyAdmins(conv, now), true);
});

test('an unread thread re-notifies only after the cooldown', () => {
  const now = Date.now();
  const justUnder = { adminNotifiedAt: new Date(now - 14 * MIN), adminLastReadAt: null };
  const justOver = { adminNotifiedAt: new Date(now - 16 * MIN), adminLastReadAt: null };
  assert.equal(shouldNotifyAdmins(justUnder, now), false);
  assert.equal(shouldNotifyAdmins(justOver, now), true);
});

test('a read that happened BEFORE the notification does not re-arm it', () => {
  const now = Date.now();
  const conv = {
    adminNotifiedAt: new Date(now - 2 * MIN),
    adminLastReadAt: new Date(now - 10 * MIN),
  };
  assert.equal(shouldNotifyAdmins(conv, now), false);
});

test('message bodies are trimmed and capped, and emptiness is rejected as ""', () => {
  assert.equal(cleanMessageBody('  مرحبا  '), 'مرحبا');
  assert.equal(cleanMessageBody('   '), '');
  assert.equal(cleanMessageBody(null), '');
  assert.equal(cleanMessageBody(undefined), '');
  assert.equal(cleanMessageBody(12345), '12345');
  const long = 'ا'.repeat(MESSAGE_MAX_LEN + 500);
  assert.equal(cleanMessageBody(long).length, MESSAGE_MAX_LEN);
});

test('windows newlines are normalized so the cap counts real characters', () => {
  assert.equal(cleanMessageBody('a\r\nb'), 'a\nb');
});
