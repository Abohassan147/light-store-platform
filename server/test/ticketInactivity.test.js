// Unit tests for the PURE decision helpers of the inactivity sweeper
// (lib/ticketInactivity.js). The sweeper's atomic claims are integration
// territory; what lives here is the timeline math and — most importantly —
// the waiting-for-customer rule: the counter only runs while the LAST STAFF
// message is newer than the last customer message.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ticketInactivityStage,
  waitingForCustomer,
  REMINDER_1_MS,
  REMINDER_2_MS,
  AUTO_CLOSE_MS,
} from '../lib/ticketInactivity.js';

const now = new Date('2026-07-31T12:00:00Z');
const ago = (ms) => new Date(now.getTime() - ms);
const H = 60 * 60 * 1000;

const order = (overrides = {}) => ({
  status: 'quote_requested',
  ticketClosedAt: null,
  ticketReminderStage: 0,
  ticketLastStaffMessageAt: null,
  ticketLastCustomerMessageAt: null,
  ...overrides,
});

test('staff never replied → never waiting on the customer, no action ever', () => {
  const o = order(); // fresh ticket, only the bot embed exists
  assert.equal(waitingForCustomer(o), false);
  assert.equal(ticketInactivityStage(o, now), null);
  // …even after a customer message and a week of silence
  const o2 = order({ ticketLastCustomerMessageAt: ago(200 * H) });
  assert.equal(ticketInactivityStage(o2, now), null);
});

test('customer wrote AFTER staff → our delay, no reminder no matter how long', () => {
  const o = order({
    ticketLastStaffMessageAt: ago(100 * H),
    ticketLastCustomerMessageAt: ago(90 * H), // customer replied last
  });
  assert.equal(waitingForCustomer(o), false);
  assert.equal(ticketInactivityStage(o, now), null);
});

test('waiting on the customer: 12h → reminder1, 48h → reminder2, 72h → close', () => {
  const at = (elapsed, stage = 0) =>
    ticketInactivityStage(
      order({ ticketLastStaffMessageAt: ago(elapsed), ticketReminderStage: stage }),
      now
    );
  assert.equal(at(11 * H), null, 'nothing before 12h');
  assert.deepEqual(at(REMINDER_1_MS), { action: 'reminder1', nextStage: 1 });
  assert.equal(at(13 * H, 1), null, 'reminder1 already sent — wait for 48h');
  assert.deepEqual(at(REMINDER_2_MS, 1), { action: 'reminder2', nextStage: 2 });
  assert.equal(at(49 * H, 2), null, 'reminder2 already sent — wait for 72h');
  assert.deepEqual(at(AUTO_CLOSE_MS, 2), { action: 'close' });
});

test('a sweeper that was down catches up: 50h with no reminders sent → reminder2 (not 1)', () => {
  const o = order({ ticketLastStaffMessageAt: ago(50 * H), ticketReminderStage: 0 });
  assert.deepEqual(ticketInactivityStage(o, now), { action: 'reminder2', nextStage: 2 });
});

test('customer reply stops the timer until a NEWER staff reply restarts it', () => {
  // Staff replied 60h ago, customer answered 55h ago → stage reset, and no
  // amount of waiting alone may restart the countdown
  const afterReply = order({
    ticketLastStaffMessageAt: ago(60 * H),
    ticketLastCustomerMessageAt: ago(55 * H),
  });
  assert.equal(ticketInactivityStage(afterReply, now), null);
  // A newer staff reply (10h ago) restarts the clock FROM that reply
  const staffAgain = order({
    ticketLastStaffMessageAt: ago(10 * H),
    ticketLastCustomerMessageAt: ago(55 * H),
  });
  assert.equal(ticketInactivityStage(staffAgain, now), null, 'only 10h elapsed');
  const staffAgainLater = order({
    ticketLastStaffMessageAt: ago(13 * H),
    ticketLastCustomerMessageAt: ago(55 * H),
  });
  assert.deepEqual(ticketInactivityStage(staffAgainLater, now), {
    action: 'reminder1',
    nextStage: 1,
  });
});

test('paid / non-sweepable statuses are never touched (webhook race)', () => {
  for (const status of ['paid', 'in_progress', 'delivered', 'completed', 'cancelled', 'refunded', 'abandoned']) {
    const o = order({ status, ticketLastStaffMessageAt: ago(100 * H) });
    assert.equal(ticketInactivityStage(o, now), null, `status ${status} must be ignored`);
  }
});

test('pending_payment IS sweepable (idle channel closes, status untouched here)', () => {
  const o = order({ status: 'pending_payment', ticketLastStaffMessageAt: ago(AUTO_CLOSE_MS) });
  assert.deepEqual(ticketInactivityStage(o, now), { action: 'close' });
});

test('an already-closed ticket is never re-processed', () => {
  const o = order({ ticketLastStaffMessageAt: ago(100 * H), ticketClosedAt: ago(1 * H) });
  assert.equal(ticketInactivityStage(o, now), null);
});
