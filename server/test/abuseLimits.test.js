// Pure tests for resolveAbuseLimits — the clamp that stands between an admin
// typo in the settings form and the protection being switched off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAbuseLimits } from '../lib/abuseLimits.js';
import {
  MAX_OPEN_TICKETS_CEILING,
  MAX_PENDING_ORDERS_CEILING,
  ORDER_COOLDOWN_MAX_SECONDS,
  MAX_ORDERS_PER_DAY_CEILING,
} from '../lib/cartLimits.js';

test('settings documents predating the feature get the recommended defaults', () => {
  assert.deepEqual(resolveAbuseLimits({}), {
    maxOpenTickets: 3,
    maxPendingOrders: 3,
    orderCooldownSeconds: 60,
    maxOrdersPerDay: 10,
  });
  // A missing settings object must behave the same, not throw
  assert.deepEqual(resolveAbuseLimits(null), resolveAbuseLimits({}));
  assert.deepEqual(resolveAbuseLimits({ abuseLimits: {} }), resolveAbuseLimits({}));
});

test('admin values inside the ceilings are used as-is', () => {
  const limits = resolveAbuseLimits({
    abuseLimits: {
      maxOpenTickets: 5,
      maxPendingOrders: 8,
      orderCooldownSeconds: 120,
      maxOrdersPerDay: 25,
    },
  });
  assert.deepEqual(limits, {
    maxOpenTickets: 5,
    maxPendingOrders: 8,
    orderCooldownSeconds: 120,
    maxOrdersPerDay: 25,
  });
});

test('absurd admin values are clamped to the code ceilings, never obeyed', () => {
  const limits = resolveAbuseLimits({
    abuseLimits: {
      maxOpenTickets: 5000,
      maxPendingOrders: 99999,
      orderCooldownSeconds: 10 ** 9,
      maxOrdersPerDay: 100000,
    },
  });
  assert.equal(limits.maxOpenTickets, MAX_OPEN_TICKETS_CEILING);
  assert.equal(limits.maxPendingOrders, MAX_PENDING_ORDERS_CEILING);
  assert.equal(limits.orderCooldownSeconds, ORDER_COOLDOWN_MAX_SECONDS);
  assert.equal(limits.maxOrdersPerDay, MAX_ORDERS_PER_DAY_CEILING);
});

test('negative values collapse to 0 rather than inverting the comparison', () => {
  const limits = resolveAbuseLimits({
    abuseLimits: {
      maxOpenTickets: -1,
      maxPendingOrders: -50,
      orderCooldownSeconds: -3,
      maxOrdersPerDay: -1,
    },
  });
  assert.deepEqual(limits, {
    maxOpenTickets: 0,
    maxPendingOrders: 0,
    orderCooldownSeconds: 0,
    maxOrdersPerDay: 0,
  });
});

test('0 is a deliberate "no limit on this dimension", not a falsy default', () => {
  const limits = resolveAbuseLimits({ abuseLimits: { maxPendingOrders: 0 } });
  assert.equal(limits.maxPendingOrders, 0);
  // The other dimensions keep their defaults
  assert.equal(limits.maxOpenTickets, 3);
});

test('junk input falls back to the default instead of producing NaN', () => {
  const limits = resolveAbuseLimits({
    abuseLimits: {
      maxOpenTickets: 'abc',
      maxPendingOrders: null,
      orderCooldownSeconds: undefined,
      maxOrdersPerDay: NaN,
    },
  });
  // null coerces to 0 through Number(), which is a valid "disabled" value;
  // everything genuinely unparseable falls back to the default
  assert.equal(limits.maxOpenTickets, 3);
  assert.equal(limits.maxPendingOrders, 0);
  assert.equal(limits.orderCooldownSeconds, 60);
  assert.equal(limits.maxOrdersPerDay, 10);
  for (const value of Object.values(limits)) assert.ok(Number.isInteger(value));
});

test('fractional values are truncated to whole units', () => {
  const limits = resolveAbuseLimits({
    abuseLimits: { maxPendingOrders: 2.9, orderCooldownSeconds: 59.5 },
  });
  assert.equal(limits.maxPendingOrders, 2);
  assert.equal(limits.orderCooldownSeconds, 59);
});
