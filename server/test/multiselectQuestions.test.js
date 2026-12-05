// The `multiselect` order-question type: the customer may tick several of
// the admin-defined options. Wire format is an ARRAY of option strings; the
// stored answer is one joined string so every downstream reader (order
// tables, Discord embeds, admin panel, exports) keeps seeing a plain
// `answer` string exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateAnswers, MULTI_ANSWER_SEPARATOR } from '../routes/orders.js';
import { sanitizeQuestions } from '../routes/admin.js';

const Q = [
  {
    label: 'الأنظمة المطلوبة',
    type: 'multiselect',
    required: true,
    options: ['نظام تذاكر', 'نظام ترحيب', 'نظام تحقق', 'نظام قوانين'],
  },
];

test('multiselect: an array of valid options is joined in OPTION order, deduped', () => {
  const clean = validateAnswers(Q, [
    { question: 'الأنظمة المطلوبة', answer: ['نظام قوانين', 'نظام تذاكر', 'نظام تذاكر', ' نظام تحقق '] },
  ]);
  assert.deepEqual(clean, [
    { question: 'الأنظمة المطلوبة', answer: ['نظام تذاكر', 'نظام تحقق', 'نظام قوانين'].join(MULTI_ANSWER_SEPARATOR) },
  ]);
});

test('multiselect: a single string is accepted as one selection', () => {
  const clean = validateAnswers(Q, [{ question: 'الأنظمة المطلوبة', answer: 'نظام ترحيب' }]);
  assert.equal(clean[0].answer, 'نظام ترحيب');
});

test('multiselect: any value outside the options is rejected with answer_invalid_option', () => {
  assert.throws(
    () => validateAnswers(Q, [{ question: 'الأنظمة المطلوبة', answer: ['نظام تذاكر', 'مزيف'] }]),
    (err) => err.status === 400 && err.code === 'answer_invalid_option' && err.params.label === 'الأنظمة المطلوبة'
  );
});

test('multiselect: required with nothing ticked (empty array / blanks) is answer_required', () => {
  for (const answer of [[], ['', '  '], undefined, '']) {
    assert.throws(
      () => validateAnswers(Q, [{ question: 'الأنظمة المطلوبة', answer }]),
      (err) => err.code === 'answer_required',
      `answer=${JSON.stringify(answer)}`
    );
  }
});

test('multiselect: optional and empty is simply omitted from the clean answers', () => {
  const optional = [{ ...Q[0], required: false }];
  assert.deepEqual(validateAnswers(optional, [{ question: 'الأنظمة المطلوبة', answer: [] }]), []);
});

test('single select still refuses an array (one answer only)', () => {
  const single = [{ label: 'الخطة', type: 'select', required: false, options: ['أساسية', 'كاملة'] }];
  assert.throws(
    () => validateAnswers(single, [{ question: 'الخطة', answer: ['أساسية', 'كاملة'] }]),
    (err) => err.code === 'answer_invalid_option'
  );
});

test('text answers given as an array are flattened to a string, never crash', () => {
  const textQ = [{ label: 'ملاحظة', type: 'text', required: false, options: [] }];
  const clean = validateAnswers(textQ, [{ question: 'ملاحظة', answer: ['a', 'b'] }]);
  assert.equal(typeof clean[0].answer, 'string');
});

// ---------- admin save-side sanitizer ----------

test('sanitizeQuestions keeps multiselect with options, downgrades it to text without', () => {
  const out = sanitizeQuestions([
    { label: 'أنظمة', type: 'multiselect', required: true, options: ['أ', ' ب ', ''] },
    { label: 'فارغ', type: 'multiselect', required: false, options: [] },
    { label: 'غريب', type: 'checkbox', required: false, options: ['x'] },
  ]);
  assert.deepEqual(out[0], { label: 'أنظمة', type: 'multiselect', required: true, options: ['أ', 'ب'] });
  assert.equal(out[1].type, 'text');
  assert.equal(out[2].type, 'text', 'unknown types still fall back to text');
});
