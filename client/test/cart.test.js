// Pure cart-state tests (src/lib/cart.js). The cart lives in localStorage, so
// it is fully attacker-editable: every one of these cases is something a
// hand-edited ls_cart can actually contain.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CART_STORAGE_KEY,
  CART_VERSION,
  sanitizeItems,
  readCart,
  writeCart,
  addItem,
  setItemQuantity,
  removeItem,
  totalUnits,
  toPreviewItems,
} from '../src/lib/cart.js';
import {
  CART_MAX_LINES,
  CART_MAX_QTY_PER_LINE,
  CART_MAX_TOTAL_UNITS,
} from '../src/lib/cartLimits.js';

let n = 0;
const oid = () => String(++n).padStart(24, 'a');

const line = (over = {}) => ({
  serviceId: oid(),
  slug: 'svc',
  title: 'خدمة',
  image: '',
  quantity: 1,
  priceAmount: 10,
  currency: 'usd',
  ...over,
});

const svc = (over = {}) => ({
  _id: oid(),
  slug: 'svc',
  title: 'خدمة',
  image: '',
  displayFinalPrice: 10,
  currency: 'usd',
  allowQuantity: true,
  minQuantity: 1,
  maxQuantity: CART_MAX_QTY_PER_LINE,
  ...over,
});

// Minimal localStorage stand-in
const fakeStorage = (initial = null) => {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_k, v) => {
      value = v;
    },
    read: () => value,
  };
};

// --- sanitizeItems ---

test('valid lines survive intact', () => {
  const items = sanitizeItems([line({ quantity: 3 }), line({ quantity: 1 })]);
  assert.equal(items.length, 2);
  assert.equal(items[0].quantity, 3);
});

test('lines with a malformed service id are dropped', () => {
  const good = line();
  const items = sanitizeItems([
    { ...line(), serviceId: 'nope' },
    { ...line(), serviceId: '' },
    { ...line(), serviceId: 123 },
    good,
  ]);
  assert.deepEqual(
    items.map((i) => i.serviceId),
    [good.serviceId]
  );
});

test('lines with a nonsense quantity are dropped, not coerced', () => {
  for (const quantity of [0, -1, 1.5, NaN, Infinity, 'abc', null, {}, true]) {
    assert.deepEqual(sanitizeItems([line({ quantity })]), [], `quantity ${String(quantity)}`);
  }
});

test('an over-ceiling quantity is clamped rather than dropped', () => {
  const [item] = sanitizeItems([line({ quantity: 9999 })]);
  assert.equal(item.quantity, CART_MAX_QTY_PER_LINE);
});

test('duplicate services collapse to the first occurrence', () => {
  const id = oid();
  const items = sanitizeItems([line({ serviceId: id, quantity: 2 }), line({ serviceId: id, quantity: 5 })]);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 2);
});

test('the cart is truncated at the line ceiling', () => {
  const items = sanitizeItems(Array.from({ length: CART_MAX_LINES + 5 }, () => line()));
  assert.equal(items.length, CART_MAX_LINES);
});

test('the total-units ceiling trims the last line instead of failing', () => {
  const items = sanitizeItems([
    line({ quantity: 25 }),
    line({ quantity: 25 }),
    line({ quantity: 25 }),
  ]);
  assert.equal(totalUnits(items), CART_MAX_TOTAL_UNITS);
  assert.equal(items.length, 2, 'the line that had no room left is dropped');
});

test('non-array input yields an empty cart', () => {
  for (const input of [null, undefined, 'x', 42, {}]) {
    assert.deepEqual(sanitizeItems(input), []);
  }
});

// --- readCart / writeCart ---

test('a round trip through storage preserves the cart', () => {
  const storage = fakeStorage();
  const items = sanitizeItems([line({ quantity: 2 })]);
  writeCart(storage, items);
  assert.deepEqual(readCart(storage), items);
});

test('an empty, corrupt or wrong-version store reads as an empty cart', () => {
  assert.deepEqual(readCart(fakeStorage(null)), []);
  assert.deepEqual(readCart(fakeStorage('{ not json')), []);
  assert.deepEqual(readCart(fakeStorage('null')), []);
  assert.deepEqual(readCart(fakeStorage(JSON.stringify({ v: 99, items: [line()] }))), []);
  assert.deepEqual(readCart(fakeStorage(JSON.stringify({ items: [line()] }))), []);
});

test('a hand-edited fractional quantity does not crash the cart', () => {
  const tampered = JSON.stringify({
    v: CART_VERSION,
    items: [line({ quantity: 1.5 }), line({ quantity: 2 })],
  });
  const items = readCart(fakeStorage(tampered));
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 2);
});

test('readCart survives a storage that throws (private mode)', () => {
  const hostile = {
    getItem() {
      throw new Error('denied');
    },
  };
  assert.deepEqual(readCart(hostile), []);
  assert.doesNotThrow(() => writeCart(hostile, []));
});

test('the storage key is the ls_ prefixed one the rest of the app uses', () => {
  assert.equal(CART_STORAGE_KEY, 'ls_cart');
});

// --- addItem ---

test('adding a new service appends a line with cached display fields', () => {
  const service = svc({ title: 'تصميم شعار', slug: 'logo', displayFinalPrice: 9.99 });
  const { items, added, reasonCode } = addItem([], service, 2);
  assert.equal(added, true);
  assert.equal(reasonCode, '', 'a clean add carries no reason code');
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 2);
  assert.equal(items[0].title, 'تصميم شعار');
  assert.equal(items[0].priceAmount, 9.99);
});

test('adding a service already in the cart increases its line', () => {
  const service = svc();
  const first = addItem([], service, 2).items;
  const { items } = addItem(first, service, 3);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 5);
});

test("a service's own maxQuantity caps the line", () => {
  const service = svc({ maxQuantity: 3 });
  const { items, added, reasonCode, reason } = addItem([], service, 10);
  assert.equal(added, true);
  assert.equal(items[0].quantity, 3);
  assert.equal(reasonCode, 'partial_add');
  assert.ok(reason.length > 0, 'the legacy Arabic reason string is still provided');
});

test('a service without allowQuantity can only ever be in the cart once', () => {
  const service = svc({ allowQuantity: false });
  const { items } = addItem([], service, 5);
  assert.equal(items[0].quantity, 1);

  const again = addItem(items, service, 1);
  assert.equal(again.added, false);
  assert.equal(again.reasonCode, 'line_limit');
});

test('the line ceiling refuses a new service with a clear reason', () => {
  let items = [];
  for (let i = 0; i < CART_MAX_LINES; i += 1) items = addItem(items, svc(), 1).items;

  const result = addItem(items, svc(), 1);
  assert.equal(result.added, false);
  assert.equal(result.reasonCode, 'max_lines');
  assert.equal(
    result.reasonParams.max,
    CART_MAX_LINES,
    'the ceiling is carried as a param so the UI can interpolate it'
  );
  assert.equal(result.items.length, CART_MAX_LINES, 'the cart is returned unchanged');
});

test('the total-units budget refuses an add that has no room', () => {
  const first = addItem([], svc(), CART_MAX_QTY_PER_LINE).items;
  const second = addItem(first, svc(), CART_MAX_QTY_PER_LINE).items;
  assert.equal(totalUnits(second), CART_MAX_TOTAL_UNITS);

  const third = addItem(second, svc(), 1);
  assert.equal(third.added, false);
});

test('adding an invalid service is refused without mutating the cart', () => {
  const items = addItem([], svc(), 1).items;
  const result = addItem(items, { _id: 'garbage' }, 1);
  assert.equal(result.added, false);
  assert.equal(result.reasonCode, 'invalid_service');
  assert.equal(result.items, items);
});

test('addItem never mutates the array it was given', () => {
  const original = addItem([], svc(), 1).items;
  const snapshot = JSON.parse(JSON.stringify(original));
  addItem(original, svc(), 2);
  assert.deepEqual(original, snapshot);
});

// --- setItemQuantity / removeItem ---

test('setting a quantity replaces it', () => {
  const service = svc();
  const items = addItem([], service, 1).items;
  const next = setItemQuantity(items, String(service._id), 7);
  assert.equal(next[0].quantity, 7);
});

test('setting a quantity to zero or less removes the line', () => {
  const service = svc();
  const items = addItem([], service, 3).items;
  assert.deepEqual(setItemQuantity(items, String(service._id), 0), []);
  assert.deepEqual(setItemQuantity(items, String(service._id), -5), []);
});

test('setting a quantity respects the ceilings against the OTHER lines', () => {
  const a = svc();
  const b = svc();
  let items = addItem([], a, 40).items;
  items = addItem(items, b, 1).items;

  // 40 already used; b can rise to at most 10 before hitting 50 total
  const next = setItemQuantity(items, String(b._id), 25);
  assert.equal(totalUnits(next), CART_MAX_TOTAL_UNITS);
});

test('removing a line leaves the others alone', () => {
  const a = svc();
  const b = svc();
  let items = addItem([], a, 1).items;
  items = addItem(items, b, 2).items;

  const next = removeItem(items, String(a._id));
  assert.equal(next.length, 1);
  assert.equal(next[0].serviceId, String(b._id));
});

// --- toPreviewItems ---

test('the API payload carries ids and quantities ONLY, never prices', () => {
  const items = addItem([], svc({ displayFinalPrice: 99 }), 2).items;
  const payload = toPreviewItems(items);
  assert.deepEqual(Object.keys(payload[0]).sort(), ['quantity', 'serviceId']);
  assert.equal(payload[0].quantity, 2);
});
