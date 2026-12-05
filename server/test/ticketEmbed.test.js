// buildTicketEmbed only touches EmbedBuilder, so it imports cleanly without a
// live bot. Two things matter here: a single-item ticket must look exactly
// like it always has, and a full 10-line cart must stay inside Discord's
// embed limits (25 fields / 1024 chars per field / 6000 total).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTicketEmbed } from '../lib/orderTickets.js';
import { CART_MAX_LINES } from '../lib/cartLimits.js';

// Discord's real caps, for reference in the assertions below
const DISCORD_MAX_FIELDS = 25;
const DISCORD_MAX_FIELD_CHARS = 1024;
const DISCORD_MAX_TOTAL_CHARS = 6000;

const baseOrder = {
  _id: 'order-1',
  orderNumber: 'LS-2026-000123',
  status: 'pending_payment',
  paymentStatus: 'pending',
  amount: 40,
  currency: 'usd',
};

const item = (over = {}) => ({
  service: `svc-${over.n ?? 1}`,
  serviceSnapshot: { title: over.title ?? 'تصميم شعار' },
  quantity: over.quantity ?? 1,
  answers: over.answers ?? [],
  pricing: { lineTotal: over.lineTotal ?? 40 },
});

const embedSize = (embed) => {
  const data = embed.toJSON();
  const fields = data.fields || [];
  const chars =
    (data.title?.length || 0) +
    fields.reduce((t, f) => t + f.name.length + f.value.length, 0);
  return { fields, chars, data };
};

test('a legacy order (no items[]) renders the classic single-service ticket', () => {
  const order = {
    ...baseOrder,
    service: 'svc-1',
    serviceSnapshot: { title: 'تصميم شعار' },
    answers: [{ question: 'اسم المشروع', answer: 'متجر' }],
    customerNote: 'ملاحظة',
  };
  const { fields } = embedSize(buildTicketEmbed(order, { title: 'تصميم شعار' }));
  const names = fields.map((f) => f.name);

  assert.deepEqual(names, [
    'رقم الطلب',
    'الخدمة',
    'حالة الطلب',
    'حالة الدفع',
    'ملاحظات العميل',
    'تفاصيل الطلب',
    'لوحة الإدارة',
  ]);
  assert.equal(fields[1].value, 'تصميم شعار');
  assert.match(fields[5].value, /اسم المشروع/);
  // No cart vocabulary leaks into a single-service ticket
  assert.ok(!names.includes('الخدمات'));
  assert.ok(!names.includes('عدد الخدمات'));
});

test('a one-item cart order renders identically to the legacy shape', () => {
  const order = { ...baseOrder, items: [item({ answers: [{ question: 'س', answer: 'ج' }] })] };
  const names = embedSize(buildTicketEmbed(order, {})).fields.map((f) => f.name);
  assert.deepEqual(names, ['رقم الطلب', 'الخدمة', 'حالة الطلب', 'حالة الدفع', 'تفاصيل الطلب', 'لوحة الإدارة']);
});

test('a multi-item order lists every service with its quantity and total', () => {
  const order = {
    ...baseOrder,
    amount: 54.97,
    items: [
      item({ n: 1, title: 'تصميم شعار', quantity: 2, lineTotal: 19.98 }),
      item({ n: 2, title: 'إعداد سيرفر', quantity: 1, lineTotal: 35 }),
    ],
  };
  const { fields } = embedSize(buildTicketEmbed(order, {}));
  const by = (name) => fields.find((f) => f.name === name);

  assert.ok(by('الخدمات'), 'plural label for a cart');
  assert.ok(!by('الخدمة'), 'the singular field is replaced, not duplicated');
  assert.match(by('الخدمات').value, /1\) تصميم شعار ×2 — 19\.98 usd/);
  assert.match(by('الخدمات').value, /2\) إعداد سيرفر — 35 usd/);
  assert.equal(by('عدد الخدمات').value, '2');
  assert.equal(by('إجمالي القطع').value, '3');
});

test('each cart item gets its own detail field, named after its service', () => {
  const order = {
    ...baseOrder,
    items: [
      item({ n: 1, title: 'تصميم شعار', answers: [{ question: 'اللون', answer: 'ذهبي' }] }),
      item({ n: 2, title: 'إعداد سيرفر', answers: [{ question: 'الاسم', answer: 'متجري' }] }),
    ],
  };
  const { fields } = embedSize(buildTicketEmbed(order, {}));
  const details = fields.filter((f) => f.name.startsWith('تفاصيل: '));

  assert.equal(details.length, 2);
  assert.equal(details[0].name, 'تفاصيل: تصميم شعار');
  assert.match(details[0].value, /ذهبي/);
  assert.equal(details[1].name, 'تفاصيل: إعداد سيرفر');
  assert.match(details[1].value, /متجري/);
});

test('items without answers contribute no empty detail fields', () => {
  const order = { ...baseOrder, items: [item({ n: 1 }), item({ n: 2, title: 'خدمة ب' })] };
  const { fields } = embedSize(buildTicketEmbed(order, {}));
  assert.equal(fields.filter((f) => f.name.startsWith('تفاصيل')).length, 0);
});

test('a full cart at the line ceiling stays inside every Discord limit', () => {
  const order = {
    ...baseOrder,
    amount: 9999,
    customerNote: 'ن'.repeat(2000),
    items: Array.from({ length: CART_MAX_LINES }, (_, i) =>
      item({
        n: i,
        title: `خدمة رقم ${i + 1} باسم طويل جداً لاختبار الحدود`,
        quantity: 25,
        lineTotal: 999.99,
        answers: [
          { question: 'س'.repeat(200), answer: 'ج'.repeat(500) },
          { question: 'س٢'.repeat(100), answer: 'ج٢'.repeat(400) },
        ],
      })
    ),
  };

  const { fields, chars } = embedSize(buildTicketEmbed(order, {}));
  assert.ok(fields.length <= DISCORD_MAX_FIELDS, `${fields.length} fields exceeds Discord's cap`);
  assert.ok(chars < DISCORD_MAX_TOTAL_CHARS, `${chars} chars exceeds Discord's cap`);
  for (const f of fields) {
    assert.ok(
      f.value.length <= DISCORD_MAX_FIELD_CHARS,
      `field "${f.name}" is ${f.value.length} chars`
    );
    assert.ok(f.value.length > 0, `field "${f.name}" must not be empty — Discord rejects that`);
  }
});

test('when detail fields are dropped, the ticket says where to find the rest', () => {
  const order = {
    ...baseOrder,
    items: Array.from({ length: CART_MAX_LINES }, (_, i) =>
      item({
        n: i,
        title: `خدمة ${i + 1}`,
        answers: [{ question: 'س'.repeat(300), answer: 'ج'.repeat(700) }],
      })
    ),
  };
  const { fields } = embedSize(buildTicketEmbed(order, {}));
  const last = fields[fields.length - 1];

  assert.match(last.value, /\/admin\/orders\/order-1/, 'the admin link is always the way out');
  if (last.name === '…') assert.match(last.value, /بقية التفاصيل/);
});

test('a missing service title degrades instead of rendering "undefined"', () => {
  const order = { ...baseOrder, items: [{ service: 's', serviceSnapshot: {}, quantity: 1 }] };
  const { fields } = embedSize(buildTicketEmbed(order, {}));
  assert.equal(fields.find((f) => f.name === 'الخدمة').value, '—');
});

// ---------- locale ('en' customers get an English ticket; 'ar' stays the default) ----------

test('locale "en" renders every field name and status label in English', () => {
  const order = {
    ...baseOrder,
    service: 'svc-1',
    serviceSnapshot: { title: 'Logo design' },
    answers: [{ question: 'Project name', answer: 'My store' }],
    customerNote: 'A note',
  };
  const { fields, data } = embedSize(buildTicketEmbed(order, { title: 'Logo design' }, 'en'));

  assert.equal(data.title, '🎫 Order ticket LS-2026-000123');
  assert.deepEqual(fields.map((f) => f.name), [
    'Order number',
    'Service',
    'Order status',
    'Payment status',
    'Customer notes',
    'Order details',
    'Admin panel',
  ]);
  assert.equal(fields[2].value, 'Awaiting payment');
  assert.match(fields[3].value, /^Awaiting payment — 40 usd$/);
});

test('locale "en" localizes the cart fields and per-item detail names', () => {
  const order = {
    ...baseOrder,
    items: [
      item({ n: 1, title: 'Logo design', quantity: 2, lineTotal: 19.98, answers: [{ question: 'Color', answer: 'Gold' }] }),
      item({ n: 2, title: 'Server setup', quantity: 1, lineTotal: 35 }),
    ],
  };
  const { fields } = embedSize(buildTicketEmbed(order, {}, 'en'));
  const by = (name) => fields.find((f) => f.name === name);

  assert.ok(by('Services'));
  assert.equal(by('Number of services').value, '2');
  assert.equal(by('Total items').value, '3');
  assert.ok(by('Details: Logo design'));
  assert.ok(!fields.some((f) => /[؀-ۿ]/.test(f.name)), 'no Arabic field names for an en customer');
});

test('an unknown status falls back to the raw enum value in both locales', () => {
  const order = { ...baseOrder, status: 'weird_status', serviceSnapshot: { title: 'x' } };
  for (const locale of [undefined, 'en']) {
    const { fields } = embedSize(buildTicketEmbed(order, { title: 'x' }, locale));
    assert.equal(fields[2].value, 'weird_status');
  }
});

test('an unsupported locale value renders Arabic (the store default)', () => {
  const order = { ...baseOrder, serviceSnapshot: { title: 'تصميم شعار' } };
  const { fields } = embedSize(buildTicketEmbed(order, { title: 'تصميم شعار' }, 'fr'));
  assert.equal(fields[0].name, 'رقم الطلب');
});

test('the order number is always the first field, cart or not', () => {
  for (const order of [
    { ...baseOrder, serviceSnapshot: { title: 'x' } },
    { ...baseOrder, items: [item(), item({ n: 2, title: 'y' })] },
  ]) {
    const { fields } = embedSize(buildTicketEmbed(order, { title: 'x' }));
    assert.equal(fields[0].name, 'رقم الطلب');
    assert.equal(fields[0].value, 'LS-2026-000123');
  }
});
