// Unit tests for the order-ticket channel naming helper.
// Format: <kind>-<year>-<seq>[-<service-slug>] — the kind ('quote'/'order')
// is decided by the caller, the numeric part comes from the order number and
// always survives truncation, the service slug keeps the old digit-stripping
// Arabic/Latin rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderTicketChannelName,
  DISCORD_CHANNEL_NAME_MAX,
} from '../lib/ticketChannelName.js';

test('quote ticket with arabic service', () => {
  assert.equal(
    buildOrderTicketChannelName({
      kind: 'quote',
      orderNumber: 'LS-2026-000123',
      serviceName: 'تجهيز سيرفر ديسكورد',
    }),
    'quote-2026-123-تجهيز-سيرفر-ديسكورد'
  );
});

test('order ticket with english service → lowercased slug', () => {
  assert.equal(
    buildOrderTicketChannelName({
      kind: 'order',
      orderNumber: 'LS-2026-000013',
      serviceName: 'Full Discord Server Setup',
    }),
    'order-2026-13-full-discord-server-setup'
  );
});

test('leading zeros are dropped from the sequence', () => {
  assert.equal(
    buildOrderTicketChannelName({ kind: 'order', orderNumber: 'LS-2027-000001' }),
    'order-2027-1'
  );
});

test('unknown kind falls back to quote, never derives from payment state', () => {
  assert.equal(
    buildOrderTicketChannelName({ kind: 'paid?', orderNumber: 'LS-2026-000002' }),
    'quote-2026-2'
  );
});

test('digits in the service name are stripped from the slug only', () => {
  const name = buildOrderTicketChannelName({
    kind: 'order',
    orderNumber: 'LS-2026-000005',
    serviceName: 'FiveM Scripts v2 2026',
  });
  assert.equal(name, 'order-2026-5-fivem-scripts-v');
});

test('symbols stripped from slug, spaces become single dashes', () => {
  assert.equal(
    buildOrderTicketChannelName({
      kind: 'quote',
      orderNumber: 'LS-2026-000007',
      serviceName: '  FiveM!! Scripts (v2.0) @ #1 $$  ',
    }),
    'quote-2026-7-fivem-scripts-v'
  );
});

test('missing/empty service name → number-only channel', () => {
  assert.equal(
    buildOrderTicketChannelName({ kind: 'quote', orderNumber: 'LS-2026-000123' }),
    'quote-2026-123'
  );
  assert.equal(
    buildOrderTicketChannelName({
      kind: 'quote',
      orderNumber: 'LS-2026-000123',
      serviceName: '123 !!',
    }),
    'quote-2026-123'
  );
});

test('malformed order number degrades to its digits, never crashes', () => {
  assert.equal(
    buildOrderTicketChannelName({ kind: 'order', orderNumber: 'WEIRD-77x', serviceName: 'شعار' }),
    'order-77-شعار'
  );
  assert.equal(buildOrderTicketChannelName({ kind: 'quote', orderNumber: '' }), 'quote');
  assert.equal(buildOrderTicketChannelName({ kind: 'quote' }), 'quote');
});

test('long service names are capped, numeric prefix always survives', () => {
  const name = buildOrderTicketChannelName({
    kind: 'order',
    orderNumber: 'LS-2026-000123',
    serviceName: 'very long service '.repeat(20),
  });
  assert.ok(name.length <= DISCORD_CHANNEL_NAME_MAX, `length ${name.length} must be <= 100`);
  assert.ok(name.startsWith('order-2026-123-'), 'numeric prefix survives truncation');
  assert.ok(!name.endsWith('-'), 'no trailing dash after truncation');
});
