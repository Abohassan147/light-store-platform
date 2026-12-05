// Pure product-form logic tests (src/lib/serviceForm.js).
//
// This logic previously lived inside a 913-line component with no coverage at
// all, despite deciding what gets sent to the pricing/payment API.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FORM,
  MIN_PAYABLE,
  MAX_PAYABLE,
  linesToArray,
  toLocalInput,
  fromLocalInput,
  pricingConfigWarning,
  servicePricingIssue,
  derivedPriceLabel,
  dependsOnLegacyPriceText,
  applyPriceType,
  discountPreview,
  quantityConfigWarning,
  toForm,
  toPayload,
  validateForm,
  invalidTabs,
  stockConfigWarning,
  baselineConfigWarning,
  QUESTION_TYPE_OPTIONS,
  questionNeedsOptions,
} from '../src/lib/serviceForm.js';

// ---------- linesToArray ----------

test('newline text becomes a trimmed, blank-free array', () => {
  assert.deepEqual(linesToArray('  أ  \n\n ب \n  \nج'), ['أ', 'ب', 'ج']);
  assert.deepEqual(linesToArray(''), []);
  assert.deepEqual(linesToArray(null), []);
  assert.deepEqual(linesToArray(undefined), []);
});

// ---------- datetime-local round trip ----------

test('an ISO date survives a round trip through the datetime-local input', () => {
  const iso = new Date(2026, 6, 29, 14, 30).toISOString();
  const local = toLocalInput(iso);
  assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(new Date(fromLocalInput(local)).getTime(), new Date(iso).getTime());
});

test('empty and invalid dates produce empty/null, never "Invalid Date"', () => {
  assert.equal(toLocalInput(''), '');
  assert.equal(toLocalInput(null), '');
  assert.equal(toLocalInput('not-a-date'), '');
  assert.equal(fromLocalInput(''), null);
  assert.equal(fromLocalInput(null), null);
});

// ---------- pricingConfigWarning ----------

test('quote services never warn about a missing amount', () => {
  assert.equal(pricingConfigWarning({ priceType: 'quote', priceAmount: 0 }), '');
});

test('fixed and starts_from require a positive amount, with type-specific wording', () => {
  assert.match(pricingConfigWarning({ priceType: 'fixed', priceAmount: 0 }), /حدّد السعر/);
  assert.match(
    pricingConfigWarning({ priceType: 'starts_from', priceAmount: 0 }),
    /الحد الأدنى/
  );
});

test('an amount above the ceiling warns', () => {
  assert.match(
    pricingConfigWarning({ priceType: 'fixed', priceAmount: MAX_PAYABLE + 1 }),
    /الحد الأعلى/
  );
  assert.equal(pricingConfigWarning({ priceType: 'fixed', priceAmount: MAX_PAYABLE }), '');
});

test('online payment below the Stripe floor warns', () => {
  const form = { priceType: 'fixed', allowOnlinePayment: true, priceAmount: 0.4 };
  assert.match(pricingConfigWarning(form), /لا يقل عن/);
  assert.equal(pricingConfigWarning({ ...form, priceAmount: MIN_PAYABLE }), '');
  // …and no warning when online payment is off
  assert.equal(pricingConfigWarning({ ...form, allowOnlinePayment: false }), '');
});

test('pricingConfigWarning tolerates a null form', () => {
  assert.equal(pricingConfigWarning(null), '');
});

// ---------- servicePricingIssue ----------

test('stored services with incoherent pricing are flagged', () => {
  assert.match(
    servicePricingIssue({ allowOnlinePayment: true, priceType: 'quote' }),
    /سعراً ثابتاً/
  );
  assert.match(
    servicePricingIssue({ priceType: 'starts_from', discount: { enabled: true }, priceAmount: 10 }),
    /للسعر الثابت فقط/
  );
  assert.match(
    servicePricingIssue({ priceType: 'fixed', allowOnlinePayment: true, priceAmount: 0.1 }),
    /مبلغ رقمي صالح/
  );
  assert.match(servicePricingIssue({ priceType: 'starts_from', priceAmount: 0 }), /السعر نصي/);
});

test('a coherent service is not flagged', () => {
  assert.equal(
    servicePricingIssue({ priceType: 'fixed', allowOnlinePayment: true, priceAmount: 25 }),
    ''
  );
  assert.equal(servicePricingIssue({ priceType: 'quote', priceAmount: 0 }), '');
  assert.equal(servicePricingIssue(null), '');
});

// ---------- derivedPriceLabel ----------

test('the price label matches what the storefront derives', () => {
  assert.equal(derivedPriceLabel({ priceType: 'quote' }), 'حسب الطلب');
  assert.equal(derivedPriceLabel({ priceType: 'fixed', priceAmount: 25 }), '$25');
  assert.equal(derivedPriceLabel({ priceType: 'fixed', priceAmount: 19.99 }), '$19.99');
  assert.equal(derivedPriceLabel({ priceType: 'starts_from', priceAmount: 15 }), 'يبدأ من $15');
  assert.equal(derivedPriceLabel({ priceType: 'fixed', priceAmount: 0 }), 'يحتاج تحديث التسعير');
});

test('legacy free-text price dependency is detected', () => {
  assert.equal(dependsOnLegacyPriceText({ priceType: 'fixed', priceAmount: 0, price: 'من 15$' }), true);
  assert.equal(dependsOnLegacyPriceText({ priceType: 'fixed', priceAmount: 20, price: 'من 15$' }), false);
  assert.equal(dependsOnLegacyPriceText({ priceType: 'quote', priceAmount: 0, price: 'x' }), false);
  assert.equal(dependsOnLegacyPriceText(null), false);
});

// ---------- applyPriceType ----------

test('leaving fixed strips online payment and the discount', () => {
  const fixed = {
    ...EMPTY_FORM,
    priceType: 'fixed',
    allowOnlinePayment: true,
    discountEnabled: true,
  };
  for (const type of ['quote', 'starts_from']) {
    const next = applyPriceType(fixed, type);
    assert.equal(next.priceType, type);
    assert.equal(next.allowOnlinePayment, false, type);
    assert.equal(next.discountEnabled, false, type);
  }
});

test('staying on fixed preserves the options', () => {
  const fixed = {
    ...EMPTY_FORM,
    priceType: 'fixed',
    allowOnlinePayment: true,
    discountEnabled: true,
  };
  const next = applyPriceType(fixed, 'fixed');
  assert.equal(next.allowOnlinePayment, true);
  assert.equal(next.discountEnabled, true);
});

test('applyPriceType does not mutate its input', () => {
  const form = { ...EMPTY_FORM, priceType: 'fixed', allowOnlinePayment: true };
  const snapshot = JSON.stringify(form);
  applyPriceType(form, 'quote');
  assert.equal(JSON.stringify(form), snapshot);
});

// ---------- discountPreview ----------

test('no discount yields null', () => {
  assert.equal(discountPreview({ ...EMPTY_FORM, discountEnabled: false }), null);
  assert.equal(discountPreview(null), null);
});

test('percent discounts compute the final price and rounded share', () => {
  const preview = discountPreview({
    discountEnabled: true,
    discountType: 'percent',
    discountPercent: 25,
    priceAmount: 80,
  });
  assert.deepEqual(preview, { base: 80, final: 60, percent: 25 });
});

test('fractional percent results are rounded to cents', () => {
  const preview = discountPreview({
    discountEnabled: true,
    discountType: 'percent',
    discountPercent: 33,
    priceAmount: 19.99,
  });
  assert.equal(preview.final, 13.39);
});

test('sale-price discounts derive the percentage', () => {
  const preview = discountPreview({
    discountEnabled: true,
    discountType: 'price',
    discountSalePrice: 30,
    priceAmount: 100,
  });
  assert.deepEqual(preview, { base: 100, final: 30, percent: 70 });
});

test('every invalid discount combination reports an error rather than a price', () => {
  const cases = [
    { discountType: 'percent', discountPercent: 0, priceAmount: 100 },
    { discountType: 'percent', discountPercent: 100, priceAmount: 100 },
    { discountType: 'percent', discountPercent: -5, priceAmount: 100 },
    { discountType: 'price', discountSalePrice: 0, priceAmount: 100 },
    { discountType: 'price', discountSalePrice: 100, priceAmount: 100 },
    { discountType: 'price', discountSalePrice: 150, priceAmount: 100 },
    { discountType: 'percent', discountPercent: 20, priceAmount: 0 },
  ];
  for (const c of cases) {
    const preview = discountPreview({ discountEnabled: true, ...c });
    assert.ok(preview.error, JSON.stringify(c));
    assert.equal(preview.final, undefined);
  }
});

// ---------- toForm / toPayload ----------

const SERVICE = {
  _id: 'svc1',
  title: 'خدمة',
  slug: 'khidma',
  shortDescription: 'وصف',
  fullDescription: 'تفاصيل',
  category: { _id: 'cat1', name: 'تصنيف' },
  priceType: 'fixed',
  priceAmount: 50,
  allowOnlinePayment: true,
  orderQuestions: [{ label: 'اسم السيرفر', type: 'text', required: true, options: [] }],
  deliveryTime: '3 أيام',
  features: ['أ', 'ب'],
  requirements: ['ج'],
  image: 'https://x/y.png',
  imageAlt: 'بديل',
  seoTitle: 's',
  seoDescription: 'd',
  seoKeywords: 'k',
  seoImage: 'i',
  available: true,
  featured: true,
  sortOrder: 3,
  discordRoleId: '123',
  autoCreateTicket: true,
  autoGrantRoleOnPayment: true,
  discount: { enabled: true, type: 'percent', percent: 20, salePrice: 0 },
};

test('toForm flattens a service, resolving the populated category to its id', () => {
  const form = toForm(SERVICE);
  assert.equal(form.category, 'cat1');
  assert.equal(form.features, 'أ\nب');
  assert.equal(form.requirements, 'ج');
  assert.equal(form.discountEnabled, true);
  assert.equal(form.discountPercent, 20);
});

test('toForm accepts an unpopulated category id', () => {
  assert.equal(toForm({ ...SERVICE, category: 'cat9' }).category, 'cat9');
});

test('toForm returns a blank form for a missing service', () => {
  assert.deepEqual(toForm(null), EMPTY_FORM);
  assert.deepEqual(toForm(undefined), EMPTY_FORM);
});

test('an explicitly unavailable service does not flip back to available', () => {
  // `available` defaults to true on the model, so a naive `|| true` here would
  // silently republish every hidden product on its next save
  assert.equal(toForm({ ...SERVICE, available: false }).available, false);
  assert.equal(toForm({ ...SERVICE, available: true }).available, true);
  assert.equal(toForm({}).available, true);
});

test('autoCreateTicket defaults to on but an explicit false survives', () => {
  assert.equal(toForm({ ...SERVICE, autoCreateTicket: false }).autoCreateTicket, false);
  assert.equal(toForm({}).autoCreateTicket, true);
});

test('service → form → payload preserves the meaningful fields', () => {
  const payload = toPayload(toForm(SERVICE));
  assert.equal(payload.title, SERVICE.title);
  assert.equal(payload.category, 'cat1');
  assert.equal(payload.priceAmount, 50);
  assert.equal(payload.allowOnlinePayment, true);
  assert.deepEqual(payload.features, ['أ', 'ب']);
  assert.deepEqual(payload.requirements, ['ج']);
  assert.equal(payload.discount.enabled, true);
  assert.equal(payload.discount.percent, 20);
  assert.equal(payload.sortOrder, 3);
});

test('the payload never carries the flat discount* fields', () => {
  const payload = toPayload(toForm(SERVICE));
  for (const key of [
    'discountEnabled',
    'discountType',
    'discountPercent',
    'discountSalePrice',
    'discountStartsAt',
    'discountEndsAt',
  ]) {
    assert.equal(key in payload, false, `${key} leaked into the payload`);
  }
});

test('a quote service never sends an amount, payment flag or discount', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    priceType: 'quote',
    priceAmount: 99,
    allowOnlinePayment: true,
    discountEnabled: true,
  });
  assert.equal(payload.priceAmount, 0);
  assert.equal(payload.allowOnlinePayment, false);
  assert.equal(payload.discount.enabled, false);
});

test('a starts_from service keeps its amount but drops payment and discount', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    priceType: 'starts_from',
    priceAmount: 15,
    allowOnlinePayment: true,
    discountEnabled: true,
  });
  assert.equal(payload.priceAmount, 15);
  assert.equal(payload.allowOnlinePayment, false);
  assert.equal(payload.discount.enabled, false);
});

test('a blank slug is omitted so the server generates one', () => {
  assert.equal(toPayload({ ...EMPTY_FORM, slug: '   ' }).slug, undefined);
  assert.equal(toPayload({ ...EMPTY_FORM, slug: ' my-slug ' }).slug, 'my-slug');
});

test('blank order questions are dropped', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    orderQuestions: [
      { label: 'حقيقي', type: 'text' },
      { label: '   ', type: 'text' },
      { label: '', type: 'text' },
    ],
  });
  assert.equal(payload.orderQuestions.length, 1);
  assert.equal(payload.orderQuestions[0].label, 'حقيقي');
});

test('non-numeric sortOrder and amount coerce to 0 instead of NaN', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    priceType: 'fixed',
    sortOrder: 'abc',
    priceAmount: 'abc',
  });
  assert.equal(payload.sortOrder, 0);
  assert.equal(payload.priceAmount, 0);
});

test('toPayload does not mutate the form', () => {
  const form = toForm(SERVICE);
  const snapshot = JSON.stringify(form);
  toPayload(form);
  assert.equal(JSON.stringify(form), snapshot);
});

// ---------- validateForm / invalidTabs ----------

test('required fields are reported per field', () => {
  const errors = validateForm({ ...EMPTY_FORM });
  assert.ok(errors.title);
  assert.ok(errors.shortDescription);
  assert.ok(errors.category);
});

test('a complete quote service passes validation', () => {
  const errors = validateForm({
    ...EMPTY_FORM,
    title: 'عنوان',
    shortDescription: 'وصف',
    category: 'cat1',
    priceType: 'quote',
  });
  assert.deepEqual(errors, {});
});

test('a labeled select question with no options blocks validation on the questions tab', () => {
  const base = {
    ...EMPTY_FORM,
    title: 'عنوان',
    shortDescription: 'وصف',
    category: 'cat1',
    priceType: 'quote',
  };

  const errors = validateForm({
    ...base,
    orderQuestions: [{ label: 'الخطة', type: 'select', required: false, options: [] }],
  });
  assert.ok(errors.orderQuestions);
  assert.ok(invalidTabs(errors).has('questions'));

  // With options the same question is fine
  const ok = validateForm({
    ...base,
    orderQuestions: [{ label: 'الخطة', type: 'select', required: false, options: ['أساسية'] }],
  });
  assert.deepEqual(ok, {});

  // A blank-label select row is dropped by toPayload — it must not block
  const blank = validateForm({
    ...base,
    orderQuestions: [{ label: '  ', type: 'select', required: false, options: [] }],
  });
  assert.deepEqual(blank, {});

  // multiselect needs options exactly like select
  const multiEmpty = validateForm({
    ...base,
    orderQuestions: [{ label: 'الأنظمة', type: 'multiselect', required: false, options: [] }],
  });
  assert.ok(multiEmpty.orderQuestions);
  const multiOk = validateForm({
    ...base,
    orderQuestions: [{ label: 'الأنظمة', type: 'multiselect', required: false, options: ['تذاكر'] }],
  });
  assert.deepEqual(multiOk, {});
});

test('QUESTION_TYPE_OPTIONS drives the admin type picker and includes multiselect', () => {
  const values = QUESTION_TYPE_OPTIONS.map((o) => o.value);
  assert.deepEqual(values, ['text', 'textarea', 'select', 'multiselect']);
  assert.ok(QUESTION_TYPE_OPTIONS.every((o) => o.label && /[؀-ۿ]/.test(o.label)), 'Arabic labels');
  assert.equal(questionNeedsOptions('select'), true);
  assert.equal(questionNeedsOptions('multiselect'), true);
  assert.equal(questionNeedsOptions('text'), false);
  assert.equal(questionNeedsOptions('textarea'), false);
});

test('pricing and discount problems surface as field errors', () => {
  const errors = validateForm({
    ...EMPTY_FORM,
    title: 'ع',
    shortDescription: 'و',
    category: 'c',
    priceType: 'fixed',
    priceAmount: 0,
  });
  assert.ok(errors.priceAmount);

  const discountErrors = validateForm({
    ...EMPTY_FORM,
    title: 'ع',
    shortDescription: 'و',
    category: 'c',
    priceType: 'fixed',
    priceAmount: 100,
    discountEnabled: true,
    discountType: 'percent',
    discountPercent: 0,
  });
  assert.ok(discountErrors.discount);
});

test('errors map to the tabs that hold them', () => {
  assert.deepEqual([...invalidTabs({ title: 'x' })], ['basic']);
  assert.deepEqual([...invalidTabs({ priceAmount: 'x', discount: 'y' })], ['pricing']);
  const tabs = invalidTabs({ title: 'a', seoTitle: 'b', discordRoleId: 'c' });
  assert.equal(tabs.has('basic'), true);
  assert.equal(tabs.has('seo'), true);
  assert.equal(tabs.has('discord'), true);
});

test('invalidTabs tolerates empty and unknown fields', () => {
  assert.deepEqual([...invalidTabs({})], []);
  assert.deepEqual([...invalidTabs(null)], []);
  assert.deepEqual([...invalidTabs({ nonexistentField: 'x' })], []);
});


// --- Quantity configuration ---

const fixedForm = (over = {}) => ({
  ...EMPTY_FORM,
  title: 'خدمة',
  shortDescription: 'وصف',
  category: 'cat',
  priceType: 'fixed',
  priceAmount: 10,
  ...over,
});

test('quantity is off by default, so existing services are unaffected', () => {
  assert.equal(EMPTY_FORM.allowQuantity, false);
  assert.equal(EMPTY_FORM.minQuantity, 1);
  assert.equal(EMPTY_FORM.maxQuantity, 1);
  assert.equal(quantityConfigWarning(EMPTY_FORM), '');
  assert.equal(quantityConfigWarning(null), '');
});

test('a coherent quantity window produces no warning', () => {
  assert.equal(
    quantityConfigWarning(fixedForm({ allowQuantity: true, minQuantity: 1, maxQuantity: 5 })),
    ''
  );
});

test('quantity outside a fixed price is warned about', () => {
  const warning = quantityConfigWarning(
    fixedForm({ priceType: 'quote', allowQuantity: true, minQuantity: 1, maxQuantity: 5 })
  );
  assert.match(warning, /السعر الثابت/);
});

test('an inverted or oversized quantity window is warned about', () => {
  assert.match(
    quantityConfigWarning(fixedForm({ allowQuantity: true, minQuantity: 5, maxQuantity: 2 })),
    /الحد الأدنى/
  );
  assert.match(
    quantityConfigWarning(fixedForm({ allowQuantity: true, minQuantity: 1, maxQuantity: 999 })),
    /25/
  );
  assert.match(
    quantityConfigWarning(fixedForm({ allowQuantity: true, minQuantity: 0, maxQuantity: 5 })),
    /أكبر من صفر/
  );
});

test('a quantity problem surfaces as a field error on the pricing tab', () => {
  const errors = validateForm(fixedForm({ allowQuantity: true, minQuantity: 9, maxQuantity: 2 }));
  assert.ok(errors.maxQuantity);
  assert.deepEqual([...invalidTabs(errors)], ['pricing']);
});

test('switching away from a fixed price clears allowQuantity', () => {
  const enabled = fixedForm({ allowQuantity: true, minQuantity: 2, maxQuantity: 8 });
  assert.equal(applyPriceType(enabled, 'quote').allowQuantity, false);
  assert.equal(applyPriceType(enabled, 'starts_from').allowQuantity, false);
  assert.equal(applyPriceType(enabled, 'fixed').allowQuantity, true);
});

test('the payload normalizes the bounds away when quantity is off', () => {
  const off = toPayload(fixedForm({ allowQuantity: false, minQuantity: 3, maxQuantity: 9 }));
  assert.equal(off.allowQuantity, false);
  assert.equal(off.minQuantity, 1, 'stale bounds must not survive a toggle-off');
  assert.equal(off.maxQuantity, 1);

  const on = toPayload(fixedForm({ allowQuantity: true, minQuantity: 2, maxQuantity: 8 }));
  assert.equal(on.allowQuantity, true);
  assert.equal(on.minQuantity, 2);
  assert.equal(on.maxQuantity, 8);

  const quote = toPayload(
    fixedForm({ priceType: 'quote', allowQuantity: true, minQuantity: 2, maxQuantity: 8 })
  );
  assert.equal(quote.allowQuantity, false);
  assert.equal(quote.maxQuantity, 1);
});

test('toForm reads the quantity config, defaulting a pre-cart service to 1/1', () => {
  const legacy = toForm({ title: 'x', priceType: 'fixed', priceAmount: 10 });
  assert.equal(legacy.allowQuantity, false);
  assert.equal(legacy.minQuantity, 1);
  assert.equal(legacy.maxQuantity, 1);

  const configured = toForm({
    title: 'x',
    priceType: 'fixed',
    priceAmount: 10,
    allowQuantity: true,
    minQuantity: 2,
    maxQuantity: 6,
  });
  assert.equal(configured.allowQuantity, true);
  assert.equal(configured.minQuantity, 2);
  assert.equal(configured.maxQuantity, 6);
});

// ---------- stock + marketing baselines ----------

test('stockConfigWarning: silent when tracking is off, loud on the obvious mistakes', () => {
  assert.equal(stockConfigWarning({ stockEnabled: false, stockQuantity: 0 }), '');
  assert.equal(stockConfigWarning(fixedForm({ stockEnabled: true, stockQuantity: 5 })), '');
  assert.match(
    stockConfigWarning(fixedForm({ stockEnabled: true, stockQuantity: 0 })),
    /نفذت الكمية/
  );
  assert.notEqual(stockConfigWarning(fixedForm({ stockEnabled: true, stockQuantity: 2.5 })), '');
  assert.notEqual(stockConfigWarning(fixedForm({ stockEnabled: true, stockQuantity: -1 })), '');
});

test('baselineConfigWarning: both rating fields together or neither', () => {
  assert.equal(baselineConfigWarning({ baselineRatingAverage: 0, baselineRatingCount: 0 }), '');
  assert.equal(baselineConfigWarning({ baselineRatingAverage: 4.5, baselineRatingCount: 10 }), '');
  assert.notEqual(baselineConfigWarning({ baselineRatingAverage: 4.5, baselineRatingCount: 0 }), '');
  assert.notEqual(baselineConfigWarning({ baselineRatingAverage: 0, baselineRatingCount: 10 }), '');
  assert.notEqual(baselineConfigWarning({ baselineRatingAverage: 7, baselineRatingCount: 10 }), '');
});

test('a half-configured baseline blocks validateForm on the stock tab', () => {
  const errors = validateForm(fixedForm({ baselineRatingAverage: 4.5, baselineRatingCount: 0 }));
  assert.ok(errors.baselineRatingAverage);
  assert.ok(invalidTabs(errors).has('stock'));
});

test('toPayload clamps the stock fields to whole non-negative units', () => {
  const payload = toPayload(
    fixedForm({
      stockEnabled: true,
      stockQuantity: '7.9',
      lowStockThreshold: -3,
      soldCountBaseline: '4128',
      baselineRatingAverage: '9',
      baselineRatingCount: '120.7',
    })
  );
  assert.equal(payload.stockEnabled, true);
  assert.equal(payload.stockQuantity, 7);
  assert.equal(payload.lowStockThreshold, 0);
  assert.equal(payload.soldCountBaseline, 4128);
  assert.equal(payload.baselineRatingAverage, 5, 'average is capped at 5');
  assert.equal(payload.baselineRatingCount, 120);
});

test('stock fields survive the toForm → toPayload round trip', () => {
  const form = toForm({
    title: 'x',
    priceType: 'fixed',
    priceAmount: 10,
    stockEnabled: true,
    stockQuantity: 25,
    lowStockThreshold: 5,
    soldCountBaseline: 300,
    baselineRatingAverage: 4.8,
    baselineRatingCount: 90,
  });
  assert.equal(form.stockEnabled, true);
  assert.equal(form.stockQuantity, 25);
  assert.equal(form.lowStockThreshold, 5);

  const payload = toPayload(form);
  assert.equal(payload.stockQuantity, 25);
  assert.equal(payload.lowStockThreshold, 5);
  assert.equal(payload.soldCountBaseline, 300);
  assert.equal(payload.baselineRatingAverage, 4.8);
  assert.equal(payload.baselineRatingCount, 90);
});

test('a pre-stock service reads as tracking-off with neutral defaults', () => {
  const legacy = toForm({ title: 'x', priceType: 'quote' });
  assert.equal(legacy.stockEnabled, false);
  assert.equal(legacy.stockQuantity, 0);
  assert.equal(legacy.lowStockThreshold, 10);
  assert.equal(legacy.soldCountBaseline, 0);
});

test('the form payload never carries the server-managed counters', () => {
  const payload = toPayload(fixedForm({ stockEnabled: true, stockQuantity: 5 }));
  assert.equal('stockReserved' in payload, false);
  assert.equal('soldCount' in payload, false);
  assert.equal('ratingSum' in payload, false);
  assert.equal('ratingCount' in payload, false);
});

// ---------- English content (en overlay) ----------

const SERVICE_EN = {
  ...SERVICE,
  orderQuestions: [
    { label: 'اسم السيرفر', type: 'text', required: true, options: [] },
    { label: 'الباقة', type: 'select', required: false, options: ['أساسية', 'كاملة'] },
  ],
  en: {
    title: 'Custom Bot',
    shortDescription: 'Short EN',
    fullDescription: 'Full EN',
    price: 'Starts from $15',
    deliveryTime: '2 - 5 days',
    features: ['Fast', 'Reliable'],
    requirements: ['Server id'],
    orderQuestions: [
      { label: 'Server name', options: [] },
      { label: 'Plan', options: ['Basic', 'Full'] },
    ],
    imageAlt: 'Bot preview',
    seoTitle: 'EN seo title',
    seoDescription: 'EN seo description',
    seoKeywords: 'bot,discord',
  },
};

test('toForm flattens the en object, joining list fields into lines', () => {
  const form = toForm(SERVICE_EN);
  assert.equal(form.enTitle, 'Custom Bot');
  assert.equal(form.enPrice, 'Starts from $15');
  assert.equal(form.enDeliveryTime, '2 - 5 days');
  assert.equal(form.enFeatures, 'Fast\nReliable');
  assert.equal(form.enRequirements, 'Server id');
  assert.equal(form.enImageAlt, 'Bot preview');
  assert.equal(form.enSeoTitle, 'EN seo title');
});

test('toForm aligns the English question rows with the base questions by index', () => {
  const form = toForm(SERVICE_EN);
  assert.equal(form.orderQuestions.length, 2);
  assert.equal(form.orderQuestions[0].enLabel, 'Server name');
  assert.equal(form.orderQuestions[1].enLabel, 'Plan');
  assert.deepEqual(form.orderQuestions[1].enOptions, ['Basic', 'Full']);
});

test('a service without en reads as empty English fields', () => {
  const form = toForm(SERVICE);
  assert.equal(form.enTitle, '');
  assert.equal(form.enFeatures, '');
  assert.equal(form.orderQuestions[0].enLabel, '');
  assert.deepEqual(form.orderQuestions[0].enOptions, []);
});

test('service → form → payload round-trips the en object', () => {
  const payload = toPayload(toForm(SERVICE_EN));
  assert.deepEqual(payload.en, {
    title: 'Custom Bot',
    shortDescription: 'Short EN',
    fullDescription: 'Full EN',
    price: 'Starts from $15',
    deliveryTime: '2 - 5 days',
    features: ['Fast', 'Reliable'],
    requirements: ['Server id'],
    orderQuestions: [
      { label: 'Server name', options: [] },
      { label: 'Plan', options: ['Basic', 'Full'] },
    ],
    imageAlt: 'Bot preview',
    seoTitle: 'EN seo title',
    seoDescription: 'EN seo description',
    seoKeywords: 'bot,discord',
  });
});

test('the payload always carries a whole en object, even when untouched', () => {
  const payload = toPayload({ ...EMPTY_FORM });
  assert.equal(typeof payload.en, 'object');
  assert.equal(payload.en.title, '');
  assert.deepEqual(payload.en.features, []);
  assert.deepEqual(payload.en.orderQuestions, []);
});

test('English fields are trimmed but never validated', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    enTitle: '  Custom Bot  ',
    enFeatures: '  Fast  \n\n Reliable ',
  });
  assert.equal(payload.en.title, 'Custom Bot');
  assert.deepEqual(payload.en.features, ['Fast', 'Reliable']);
  // No en field participates in validation
  const errors = validateForm(fixedForm({ enTitle: 'x'.repeat(500) }));
  assert.deepEqual(errors, {});
});

test('dropping a blank base question drops its English row too, keeping alignment', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    orderQuestions: [
      { label: 'حقيقي', type: 'text', required: false, options: [], enLabel: 'Real', enOptions: [] },
      { label: '   ', type: 'text', required: false, options: [], enLabel: 'Orphan EN', enOptions: [] },
      { label: 'ثانٍ', type: 'select', required: false, options: ['أ'], enLabel: '', enOptions: ['A'] },
    ],
  });
  assert.equal(payload.orderQuestions.length, 2);
  assert.equal(payload.en.orderQuestions.length, 2);
  assert.equal(payload.en.orderQuestions[0].label, 'Real');
  // The blank base question's translation never leaks into another slot
  assert.equal(payload.en.orderQuestions[1].label, '');
  assert.deepEqual(payload.en.orderQuestions[1].options, ['A']);
});

test('the base orderQuestions payload never carries the en row fields', () => {
  const payload = toPayload({
    ...EMPTY_FORM,
    orderQuestions: [
      { label: 'سؤال', type: 'text', required: true, options: [], enLabel: 'Q', enOptions: [] },
    ],
  });
  assert.equal('enLabel' in payload.orderQuestions[0], false);
  assert.equal('enOptions' in payload.orderQuestions[0], false);
});

test('the flat en* fields never leak into the payload', () => {
  const payload = toPayload(toForm(SERVICE_EN));
  for (const key of Object.keys(payload)) {
    assert.equal(/^en[A-Z]/.test(key), false, `${key} leaked into the payload`);
  }
});

test('English errors would dot the english tab', () => {
  assert.deepEqual([...invalidTabs({ enTitle: 'x' })], ['english']);
  assert.deepEqual([...invalidTabs({ en: 'x' })], ['english']);
});
