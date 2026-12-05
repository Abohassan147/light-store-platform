// Stable customer-facing error codes: the terminal HTTP handlers
// (lib/httpErrors.js) and the order-route validation errors both carry a
// machine `code` alongside the unchanged Arabic message — and never leak
// stack traces or internals.
import test from 'node:test';
import assert from 'node:assert/strict';

import { notFoundHandler, errorHandler } from '../lib/httpErrors.js';
import { validateAnswers } from '../routes/orders.js';
import { normalizeOrderRequest } from '../lib/cartRequest.js';
import { quantityIssueInfo } from '../lib/cart.js';
import { stockIssueInfo } from '../lib/stock.js';

// Minimal res double capturing what Express would send
function mockRes() {
  const res = { statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

// ---------- global 404 ----------

test('global 404 answers JSON with the not_found code and no internals', () => {
  const res = mockRes();
  notFoundHandler({ method: 'GET', path: '/api/nope' }, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { message: 'المسار غير موجود', code: 'not_found' });
});

// ---------- global error handler ----------

test('a thrown 4xx becomes the generic 400 with invalid_payload — original message never leaks', () => {
  const err = new Error('mongo said something internal at /var/db');
  err.status = 422;
  const res = mockRes();
  errorHandler(err, { method: 'POST', path: '/api/orders' }, res, () => {});
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { message: 'بيانات غير صالحة', code: 'invalid_payload' });
});

test('an unexpected error becomes 500 with server_error — no stack, no err.message', () => {
  const err = new Error('ECONNREFUSED 10.0.0.5:27017');
  const res = mockRes();
  // console noise from the handler is expected; silence it for the test
  const orig = console.error;
  console.error = () => {};
  try {
    errorHandler(err, { method: 'GET', path: '/api/services' }, res, () => {});
  } finally {
    console.error = orig;
  }
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { message: 'حدث خطأ في الخادم', code: 'server_error' });
  assert.equal(JSON.stringify(res.body).includes('ECONNREFUSED'), false);
});

// ---------- order-route validation codes ----------

const QUESTIONS = [
  { label: 'اسم السيرفر', type: 'text', required: true, options: [] },
  { label: 'الخطة', type: 'select', required: false, options: ['أساسية', 'كاملة'] },
];

test('a missing required answer throws answer_required with label params (single flow)', () => {
  try {
    validateAnswers(QUESTIONS, [], { serviceTitle: '' });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.status, 400);
    assert.equal(err.code, 'answer_required');
    assert.deepEqual(err.params, { label: 'اسم السيرفر', serviceTitle: '' });
    assert.equal(err.message, 'حقل "اسم السيرفر" مطلوب');
  }
});

test('the cart flow uses the cart_ variant carrying the service name', () => {
  try {
    validateAnswers(QUESTIONS, [], { serviceTitle: 'تصميم شعار' });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'cart_answer_required');
    assert.equal(err.params.serviceTitle, 'تصميم شعار');
    assert.equal(err.message, 'حقل "اسم السيرفر" مطلوب — خدمة «تصميم شعار»');
  }
});

test('an unknown select value throws answer_invalid_option', () => {
  try {
    validateAnswers(
      QUESTIONS,
      [
        { question: 'اسم السيرفر', answer: 'srv' },
        { question: 'الخطة', answer: 'مزيفة' },
      ],
      { serviceTitle: '' }
    );
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'answer_invalid_option');
    assert.equal(err.params.label, 'الخطة');
  }
});

// ---------- lib results the route forwards verbatim ----------

test('normalizeOrderRequest failures carry code + message', () => {
  const bad = normalizeOrderRequest({ serviceId: 'not-an-id' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid_service_id');
  assert.equal(typeof bad.message, 'string');

  const dup = normalizeOrderRequest({
    items: [
      { serviceId: '0123456789abcdef01234567', quantity: 1 },
      { serviceId: '0123456789abcdef01234567', quantity: 1 },
    ],
  });
  assert.equal(dup.code, 'cart_duplicate_service');
});

test('quantity and stock infos expose { code, message, params }', () => {
  const qty = quantityIssueInfo({ title: 'خدمة', allowQuantity: false }, 3);
  assert.equal(qty.code, 'quantity_not_allowed');
  assert.deepEqual(qty.params, { title: 'خدمة' });

  const stock = stockIssueInfo(
    { title: 'خدمة', stockEnabled: true, stockQuantity: 2, stockReserved: 0 },
    5
  );
  assert.equal(stock.code, 'insufficient_stock');
  assert.deepEqual(stock.params, { title: 'خدمة', remaining: 2 });
});
