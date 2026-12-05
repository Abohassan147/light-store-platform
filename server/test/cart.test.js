// Pure tests for cart shape + quantity sanity. This is the layer that runs
// BEFORE any DB access, so it is the one that has to reject nonsense cheaply.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { normalizeCartLines, quantityIssue } from '../lib/cart.js';
import { normalizeOrderRequest } from '../lib/cartRequest.js';
import {
  CART_MAX_LINES,
  CART_MAX_QTY_PER_LINE,
  CART_MAX_TOTAL_UNITS,
} from '../lib/cartLimits.js';

const id = () => new mongoose.Types.ObjectId().toString();

test('a well-formed cart is accepted and normalized', () => {
  const a = id();
  const b = id();
  const res = normalizeCartLines([
    { serviceId: a, quantity: 3 },
    { serviceId: b, quantity: 1, answers: [{ question: 'س', answer: 'ج' }] },
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.lines.length, 2);
  assert.deepEqual(res.lines[0], { serviceId: a, quantity: 3, answers: [] });
  assert.equal(res.lines[1].answers.length, 1);
});

test('an absent or null quantity means one', () => {
  assert.equal(normalizeCartLines([{ serviceId: id() }]).lines[0].quantity, 1);
  assert.equal(normalizeCartLines([{ serviceId: id(), quantity: null }]).lines[0].quantity, 1);
});

test("a numeric string quantity is accepted (older clients send '2')", () => {
  const res = normalizeCartLines([{ serviceId: id(), quantity: '2' }]);
  assert.equal(res.ok, true);
  assert.equal(res.lines[0].quantity, 2);
  assert.equal(typeof res.lines[0].quantity, 'number');
});

test('every flavour of nonsense quantity is refused', () => {
  // `true` and `[]` matter: Number() would turn them into 1 and 0, so the
  // guard has to reject by TYPE before coercing
  for (const quantity of [1.5, -1, 0, NaN, Infinity, -Infinity, 1e9, 'abc', '', {}, [], true, false]) {
    const res = normalizeCartLines([{ serviceId: id(), quantity }]);
    assert.equal(res.ok, false, `quantity ${String(quantity)} should be refused`);
    assert.match(res.message, /الكمية/);
  }
});

test('quantity above the per-line ceiling is refused', () => {
  assert.equal(normalizeCartLines([{ serviceId: id(), quantity: CART_MAX_QTY_PER_LINE }]).ok, true);
  const over = normalizeCartLines([{ serviceId: id(), quantity: CART_MAX_QTY_PER_LINE + 1 }]);
  assert.equal(over.ok, false);
  assert.match(over.message, new RegExp(String(CART_MAX_QTY_PER_LINE)));
});

test('an empty or non-array cart is refused', () => {
  for (const items of [[], null, undefined, 'nope', {}]) {
    const res = normalizeCartLines(items);
    assert.equal(res.ok, false);
    assert.match(res.message, /فارغة/);
  }
});

test('too many distinct lines is refused', () => {
  const ok = Array.from({ length: CART_MAX_LINES }, () => ({ serviceId: id(), quantity: 1 }));
  assert.equal(normalizeCartLines(ok).ok, true);

  const over = [...ok, { serviceId: id(), quantity: 1 }];
  const res = normalizeCartLines(over);
  assert.equal(res.ok, false);
  assert.match(res.message, new RegExp(String(CART_MAX_LINES)));
});

test('total units across the cart is capped', () => {
  // 3 lines × 25 = 75 units, over the 50-unit ceiling
  const items = Array.from({ length: 3 }, () => ({ serviceId: id(), quantity: 25 }));
  const res = normalizeCartLines(items);
  assert.equal(res.ok, false);
  assert.match(res.message, new RegExp(String(CART_MAX_TOTAL_UNITS)));
});

test('a duplicate service is refused rather than silently merged', () => {
  const same = id();
  const res = normalizeCartLines([
    { serviceId: same, quantity: 1 },
    { serviceId: same, quantity: 2 },
  ]);
  assert.equal(res.ok, false);
  assert.match(res.message, /مكررة/);
});

test('a malformed service id is refused before any DB access', () => {
  for (const serviceId of ['', 'not-an-id', '123', null, undefined, 42]) {
    const res = normalizeCartLines([{ serviceId, quantity: 1 }]);
    assert.equal(res.ok, false);
    assert.match(res.message, /معرّف الخدمة/);
  }
});

// --- per-service quantity config ---

test('a service without allowQuantity is locked to exactly 1', () => {
  const service = { title: 'خدمة', allowQuantity: false };
  assert.equal(quantityIssue(service, 1), null);
  assert.match(quantityIssue(service, 2), /لا تدعم تعدد الكمية/);
});

test('allowQuantity enforces the admin min/max window', () => {
  const service = { title: 'خدمة', allowQuantity: true, minQuantity: 2, maxQuantity: 5 };
  assert.equal(quantityIssue(service, 2), null);
  assert.equal(quantityIssue(service, 5), null);
  assert.match(quantityIssue(service, 1), /بين 2 و 5/);
  assert.match(quantityIssue(service, 6), /بين 2 و 5/);
});

test('an incoherent min/max stored on a service cannot invert the check', () => {
  // max below min — the effective window collapses to [min, min]
  const service = { title: 'خدمة', allowQuantity: true, minQuantity: 5, maxQuantity: 2 };
  assert.equal(quantityIssue(service, 5), null);
  assert.ok(quantityIssue(service, 3));
});

// --- request normalization ---

test('the legacy single-service body becomes a one-line cart', () => {
  const serviceId = id();
  const res = normalizeOrderRequest({
    serviceId,
    answers: [{ question: 'س', answer: 'ج' }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.isMultiLine, false);
  assert.deepEqual(res.lines, [
    { serviceId, quantity: 1, answers: [{ question: 'س', answer: 'ج' }] },
  ]);
});

test('a legacy body with a bad id keeps the original single-service message', () => {
  const res = normalizeOrderRequest({ serviceId: 'nope' });
  assert.equal(res.ok, false);
  assert.equal(res.message, 'معرّف الخدمة غير صالح');
});

// The single-service order page sends items[] too, so a ONE-line items[] body
// must stay the single-service flow — flagging it multi-line made every
// quote/starts_from service unorderable from its own order page.
test('a one-line items[] body is not multi-line', () => {
  const res = normalizeOrderRequest({ items: [{ serviceId: id(), quantity: 4 }] });
  assert.equal(res.ok, true);
  assert.equal(res.isMultiLine, false);
  assert.equal(res.lines[0].quantity, 4);
});

test('a real multi-line cart is flagged multi-line', () => {
  const res = normalizeOrderRequest({
    items: [{ serviceId: id(), quantity: 1 }, { serviceId: id(), quantity: 2 }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.isMultiLine, true);
  assert.equal(res.lines.length, 2);
});

test('items[] takes precedence and is validated as a cart', () => {
  const res = normalizeOrderRequest({ serviceId: id(), items: [{ serviceId: id(), quantity: 0 }] });
  assert.equal(res.ok, false);
  assert.match(res.message, /الكمية/);
});

test('an empty body is refused without throwing', () => {
  assert.equal(normalizeOrderRequest(undefined).ok, false);
  assert.equal(normalizeOrderRequest({}).ok, false);
});
