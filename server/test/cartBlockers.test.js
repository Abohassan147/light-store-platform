// Cart-preview blocker builders (lib/cartBlockers.js): the {type, code,
// message, params} contract, byte-identical Arabic fallbacks, and the proof
// that structuring the description changed NOTHING about what blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blocker,
  lineIssueInfo,
  removedEntry,
  REMOVED_ITEMS_BLOCKER,
  EMPTY_CART_BLOCKER,
} from '../lib/cartBlockers.js';
import { quantityIssue } from '../lib/cart.js';
import { stockIssue } from '../lib/stock.js';

const svc = (over = {}) => ({
  _id: '0123456789abcdef01234567',
  title: 'تصميم شعار',
  allowQuantity: true,
  minQuantity: 1,
  maxQuantity: 5,
  stockEnabled: true,
  stockQuantity: 3,
  stockReserved: 0,
  ...over,
});

test('blocker() emits the full contract: type + code + message (+ params when given)', () => {
  const b = blocker('quantity', { code: 'out_of_stock', message: 'نفدت', params: { title: 'خدمة' } });
  assert.deepEqual(b, { type: 'quantity', code: 'out_of_stock', message: 'نفدت', params: { title: 'خدمة' } });
  // params omitted entirely when absent — not sent as undefined
  assert.deepEqual(Object.keys(blocker('empty', { code: 'cart_empty', message: 'x' })), ['type', 'code', 'message']);
});

test('lineIssueInfo checks quantity bounds BEFORE stock — the historical order', () => {
  // quantity out of range AND out of stock → the quantity issue wins
  const info = lineIssueInfo(svc({ stockQuantity: 0 }), 9);
  assert.equal(info.code, 'quantity_out_of_range');
  // in-bounds but over stock → the stock issue
  assert.equal(lineIssueInfo(svc(), 5).code, 'insufficient_stock');
  // clean line → null, exactly like the legacy string helpers
  assert.equal(lineIssueInfo(svc(), 2), null);
});

test('lineIssueInfo messages are byte-identical to the legacy text helpers', () => {
  for (const [service, qty] of [
    [svc({ allowQuantity: false }), 3],
    [svc(), 9],
    [svc(), 5],
    [svc({ stockQuantity: 0 }), 1],
  ]) {
    const legacy = quantityIssue(service, qty) || stockIssue(service, qty) || null;
    assert.equal(lineIssueInfo(service, qty)?.message ?? null, legacy);
  }
});

test('unchanged blocking behavior: a line blocks exactly when the legacy helpers said so', () => {
  const cases = [
    [svc(), 2, false],
    [svc(), 5, true],
    [svc({ allowQuantity: false }), 1, false],
    [svc({ allowQuantity: false }), 2, true],
    [svc({ stockEnabled: false }), 4, false],
  ];
  for (const [service, qty, blocks] of cases) {
    const legacyBlocks = Boolean(quantityIssue(service, qty) || stockIssue(service, qty));
    assert.equal(Boolean(lineIssueInfo(service, qty)), legacyBlocks);
    assert.equal(legacyBlocks, blocks);
  }
});

test('removedEntry variants keep the byte-identical Arabic reasons + add codes', () => {
  const gone = removedEntry.gone('0123456789abcdef01234567');
  assert.equal(gone.reason, 'لم تعد هذه الخدمة موجودة');
  assert.equal(gone.code, 'cart_service_gone');
  assert.equal(gone.title, '');

  const unavailable = removedEntry.unavailable(svc());
  assert.equal(unavailable.reason, 'خدمة «تصميم شعار» غير متاحة حالياً');
  assert.equal(unavailable.code, 'cart_removed_unavailable');
  assert.deepEqual(unavailable.params, { title: 'تصميم شعار' });

  const notPayable = removedEntry.notPayable(svc());
  assert.equal(notPayable.reason, 'خدمة «تصميم شعار» تُطلب بشكل منفصل (تسعير حسب الطلب)');
  assert.equal(notPayable.code, 'cart_removed_not_payable');
});

test('the summary/empty blockers keep their historical Arabic messages', () => {
  const removed = REMOVED_ITEMS_BLOCKER();
  assert.equal(removed.type, 'removed_items');
  assert.equal(removed.code, 'cart_items_removed');
  assert.equal(removed.message, 'أُزيلت خدمات لم تعد متاحة من سلتك — راجع السلة قبل المتابعة');

  const empty = EMPTY_CART_BLOCKER();
  assert.equal(empty.type, 'empty');
  assert.equal(empty.code, 'cart_empty');
  assert.equal(empty.message, 'سلتك فارغة — أضف خدمة واحدة على الأقل');
});
