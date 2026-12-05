// Pure stock logic (lib/stock.js) — no DB needed: availability math, the
// purchasable verdict, the Arabic line messages and the customer-safe public
// shape (the exact number must only leak below the low-stock threshold).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STOCK_RESERVATION_MS,
  availableStock,
  isInStock,
  isPurchasable,
  stockIssue,
  publicStock,
} from '../lib/stock.js';

test('reservation window is 60 minutes', () => {
  assert.equal(STOCK_RESERVATION_MS, 60 * 60 * 1000);
});

test('availableStock: tracking off → Infinity, whatever the counters say', () => {
  assert.equal(availableStock({ stockEnabled: false, stockQuantity: 0 }), Infinity);
  assert.equal(availableStock({}), Infinity);
  assert.equal(availableStock(null), Infinity);
  // stockEnabled must be literally true — truthy junk is not tracking
  assert.equal(availableStock({ stockEnabled: 'yes', stockQuantity: 0 }), Infinity);
});

test('availableStock: quantity minus reserved, floored at zero', () => {
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: 10, stockReserved: 3 }), 7);
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: 5, stockReserved: 0 }), 5);
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: 0, stockReserved: 0 }), 0);
});

test('availableStock: drifted reserved > quantity never goes negative', () => {
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: 2, stockReserved: 5 }), 0);
});

test('availableStock: junk counters read as zero', () => {
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: NaN, stockReserved: -4 }), 0);
  assert.equal(availableStock({ stockEnabled: true, stockQuantity: 3, stockReserved: -1 }), 3);
});

test('isPurchasable matrix: available AND in stock', () => {
  const cases = [
    // [available, stockEnabled, quantity, reserved, expected]
    [true, false, 0, 0, true], // untracked → stock never blocks
    [true, true, 5, 0, true],
    [true, true, 5, 5, false], // fully reserved
    [true, true, 0, 0, false], // sold out
    [false, false, 0, 0, false], // admin switch wins
    [false, true, 5, 0, false],
  ];
  for (const [available, stockEnabled, stockQuantity, stockReserved, expected] of cases) {
    assert.equal(
      isPurchasable({ available, stockEnabled, stockQuantity, stockReserved }),
      expected,
      JSON.stringify({ available, stockEnabled, stockQuantity, stockReserved })
    );
  }
});

test('isInStock ignores the admin availability switch', () => {
  assert.equal(isInStock({ available: false, stockEnabled: true, stockQuantity: 1 }), true);
});

test('stockIssue: silent for untracked services', () => {
  assert.equal(stockIssue({ stockEnabled: false, title: 'خدمة' }, 99), '');
});

test('stockIssue: sold out and over-remaining get distinct Arabic messages', () => {
  const soldOut = stockIssue({ stockEnabled: true, title: 'بوت ديسكورد', stockQuantity: 0 }, 1);
  assert.match(soldOut, /نفدت/);
  assert.match(soldOut, /بوت ديسكورد/);

  const tooMany = stockIssue(
    { stockEnabled: true, title: 'بوت ديسكورد', stockQuantity: 3, stockReserved: 0 },
    5
  );
  assert.match(tooMany, /3 فقط/);
  assert.equal(
    stockIssue({ stockEnabled: true, title: 'x', stockQuantity: 3, stockReserved: 0 }, 3),
    ''
  );
});

test('publicStock: untracked → neutral shape, no numbers', () => {
  assert.deepEqual(publicStock({ stockEnabled: false }), {
    enabled: false,
    inStock: true,
    lowStock: false,
    remaining: null,
  });
});

test('publicStock: remaining is hidden at/above the threshold, shown below it', () => {
  const base = { stockEnabled: true, lowStockThreshold: 10 };
  assert.equal(publicStock({ ...base, stockQuantity: 50 }).remaining, null);
  assert.equal(publicStock({ ...base, stockQuantity: 10 }).remaining, null); // == threshold
  assert.equal(publicStock({ ...base, stockQuantity: 9 }).remaining, 9);
  assert.equal(publicStock({ ...base, stockQuantity: 9 }).lowStock, true);
  // Reserved units reduce what the customer is told about
  assert.equal(publicStock({ ...base, stockQuantity: 12, stockReserved: 5 }).remaining, 7);
});

test('publicStock: sold out → inStock false, remaining 0, not lowStock', () => {
  const s = publicStock({ stockEnabled: true, stockQuantity: 0, lowStockThreshold: 10 });
  assert.deepEqual(s, { enabled: true, inStock: false, lowStock: false, remaining: 0 });
});

test('publicStock: threshold 0 never exposes a number', () => {
  const s = publicStock({ stockEnabled: true, stockQuantity: 2, lowStockThreshold: 0 });
  assert.equal(s.remaining, null);
  assert.equal(s.lowStock, false);
});
