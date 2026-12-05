// Net-paid-revenue rule tests (lib/orderStats.js).
//
// The point of this file is NOT to re-test arithmetic — it is to stop the two
// implementations of one rule from drifting apart again. `netPaidAmount` runs
// in Node over hydrated documents (loyalty tiers); `NET_AMOUNT_EXPR` runs
// inside MongoDB over the same documents (dashboard + analytics). They used to
// disagree, which is how the dashboard ended up counting refunded money as
// revenue. Every fixture below is evaluated through BOTH paths and asserted
// equal. No database is needed: `evalExpr` is a tiny interpreter for the exact
// aggregation operators the expression uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAID_ACTIVE_MATCH,
  NET_AMOUNT_EXPR,
  GROSS_AMOUNT_EXPR,
  REFUNDED_AMOUNT_EXPR,
  netPaidAmount,
} from '../lib/orderStats.js';
import { isPaidActive, eligiblePaidStats } from '../lib/orderRoles.js';

/* Minimal evaluator for the aggregation subset used by orderStats.js:
   $max, $subtract, $ifNull, $cond, $gt, $divide, $multiply and '$field' path
   references (dotted paths included). Deliberately tiny — it exists to prove
   the EXPRESSION's semantics, not to emulate MongoDB. */
function evalExpr(expr, doc) {
  if (typeof expr === 'string' && expr.startsWith('$')) {
    const value = expr
      .slice(1)
      .split('.')
      .reduce((o, k) => (o == null ? undefined : o[k]), doc);
    return value === undefined ? null : value;
  }
  if (expr === null || typeof expr !== 'object') return expr;
  if (Array.isArray(expr)) return expr.map((e) => evalExpr(e, doc));

  const [op, args] = Object.entries(expr)[0];
  const list = Array.isArray(args) ? args.map((a) => evalExpr(a, doc)) : [evalExpr(args, doc)];
  switch (op) {
    case '$max':
      return Math.max(...list.map(Number));
    case '$subtract':
      return Number(list[0]) - Number(list[1]);
    case '$ifNull':
      return list[0] === null || list[0] === undefined ? list[1] : list[0];
    case '$cond':
      return list[0] ? list[1] : list[2];
    case '$gt':
      return Number(list[0]) > Number(list[1]);
    case '$divide':
      return Number(list[0]) / Number(list[1]);
    case '$multiply':
      return list.reduce((a, b) => Number(a) * Number(b), 1);
    default:
      throw new Error(`evalExpr: unsupported operator ${op}`);
  }
}

// Every interesting shape an Order can take at the money fields
const FIXTURES = [
  { label: 'plain paid order', doc: { amount: 100 }, net: 100 },
  { label: 'partial refund', doc: { amount: 100, refundedAmount: 30 }, net: 70 },
  { label: 'refund equals amount', doc: { amount: 100, refundedAmount: 100 }, net: 0 },
  { label: 'refund exceeds amount (clamped)', doc: { amount: 100, refundedAmount: 150 }, net: 0 },
  { label: 'missing refundedAmount', doc: { amount: 42 }, net: 42 },
  { label: 'null refundedAmount', doc: { amount: 42, refundedAmount: null }, net: 42 },
  { label: 'null amount', doc: { amount: null, refundedAmount: 0 }, net: 0 },
  { label: 'both missing', doc: {}, net: 0 },
  { label: 'zero amount', doc: { amount: 0, refundedAmount: 0 }, net: 0 },
  { label: 'fractional amounts', doc: { amount: 19.99, refundedAmount: 4.99 }, net: 15 },
  // Multi-currency shapes: presentment `amount` + base `amountUsd`/`fxRate`.
  // Net reports in the BASE currency; refunds (presentment) divide by fxRate.
  { label: 'ILS order, no refund', doc: { amount: 92.5, amountUsd: 25, fxRate: 3.7 }, net: 25 },
  {
    label: 'ILS order, partial refund in ILS',
    doc: { amount: 92.5, amountUsd: 25, fxRate: 3.7, refundedAmount: 37 },
    net: 15,
  },
  {
    label: 'full presentment refund nets to zero in base',
    doc: { amount: 92.5, amountUsd: 25, fxRate: 3.7, refundedAmount: 92.5 },
    net: 0,
  },
  { label: 'usd order with explicit snapshots', doc: { amount: 25, amountUsd: 25, fxRate: 1 }, net: 25 },
  { label: 'legacy null snapshots fall back to amount', doc: { amount: 25, amountUsd: null, fxRate: null }, net: 25 },
];

test('netPaidAmount matches the documented net rule on every shape', () => {
  for (const { label, doc, net } of FIXTURES) {
    assert.equal(Math.round(netPaidAmount(doc) * 100) / 100, net, label);
  }
});

test('NET_AMOUNT_EXPR agrees with netPaidAmount on every shape', () => {
  for (const { label, doc } of FIXTURES) {
    const fromExpr = Math.round(evalExpr(NET_AMOUNT_EXPR, doc) * 100) / 100;
    const fromJs = Math.round(netPaidAmount(doc) * 100) / 100;
    assert.equal(fromExpr, fromJs, `${label}: pipeline ${fromExpr} vs JS ${fromJs}`);
  }
});

test('gross and refunded expressions default missing fields to 0', () => {
  assert.equal(evalExpr(GROSS_AMOUNT_EXPR, {}), 0);
  assert.equal(evalExpr(REFUNDED_AMOUNT_EXPR, {}), 0);
  assert.equal(evalExpr(GROSS_AMOUNT_EXPR, { amount: 80, refundedAmount: 20 }), 80);
  assert.equal(evalExpr(REFUNDED_AMOUNT_EXPR, { amount: 80, refundedAmount: 20 }), 20);
});

test('gross minus refunded equals net whenever the refund does not exceed the charge', () => {
  const doc = { amount: 250, refundedAmount: 75 };
  const gross = evalExpr(GROSS_AMOUNT_EXPR, doc);
  const refunded = evalExpr(REFUNDED_AMOUNT_EXPR, doc);
  assert.equal(gross - refunded, netPaidAmount(doc));
});

// ---------- the $match half of the rule ----------

test('PAID_ACTIVE_MATCH mirrors isPaidActive exactly', () => {
  // The shapes a $match on { paymentStatus:'paid', status:{$ne:'refunded'} }
  // must accept/reject, checked against the in-memory predicate.
  const orders = [
    { paymentStatus: 'paid', status: 'completed' },
    { paymentStatus: 'paid', status: 'in_progress' },
    { paymentStatus: 'paid', status: 'refunded' },
    { paymentStatus: 'pending', status: 'pending_payment' },
    { paymentStatus: 'failed', status: 'payment_failed' },
    { paymentStatus: 'refunded', status: 'refunded' },
    { paymentStatus: 'not_required', status: 'quote_requested' },
  ];
  const matches = (o) =>
    o.paymentStatus === PAID_ACTIVE_MATCH.paymentStatus &&
    o.status !== PAID_ACTIVE_MATCH.status.$ne;

  for (const o of orders) {
    assert.equal(matches(o), isPaidActive(o), `${o.paymentStatus}/${o.status}`);
  }
});

test('a fully refunded order is excluded entirely, not just netted to zero', () => {
  // status 'refunded' with NO refundedAmount recorded: the $match must drop it,
  // because NET_AMOUNT_EXPR alone would still count the full amount.
  const doc = { paymentStatus: 'paid', status: 'refunded', amount: 500, refundedAmount: 0 };
  assert.equal(isPaidActive(doc), false);
  assert.equal(evalExpr(NET_AMOUNT_EXPR, doc), 500); // ← why the $match matters
  assert.deepEqual(eligiblePaidStats([doc]), { paidOrders: 0, totalSpent: 0 });
});

// ---------- the caller that must not regress ----------

test('eligiblePaidStats still sums net spend across a mixed order history', () => {
  const orders = [
    { paymentStatus: 'paid', status: 'completed', amount: 100 },
    { paymentStatus: 'paid', status: 'delivered', amount: 100, refundedAmount: 40 },
    { paymentStatus: 'paid', status: 'refunded', amount: 300 }, // excluded
    { paymentStatus: 'pending', status: 'pending_payment', amount: 999 }, // excluded
    { paymentStatus: 'paid', status: 'completed', amount: 50, refundedAmount: 80 }, // clamped to 0
  ];
  assert.deepEqual(eligiblePaidStats(orders), { paidOrders: 3, totalSpent: 160 });

  // …and the same total reached through the aggregation expression
  const viaExpr = orders
    .filter(isPaidActive)
    .reduce((sum, o) => sum + evalExpr(NET_AMOUNT_EXPR, o), 0);
  assert.equal(viaExpr, 160);
});
