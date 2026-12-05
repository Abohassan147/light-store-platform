// Pure review/rating display logic tests (src/lib/reviews.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  distributionRows,
  formatReviewDate,
  reviewFormIssue,
} from '../src/lib/reviews.js';

// ---------- distributionRows ----------

test('rows come back 5→1 with counts and percents', () => {
  const rows = distributionRows({ 5: 6, 4: 3, 3: 1, 2: 0, 1: 0 }, 10);
  assert.deepEqual(
    rows.map((r) => r.stars),
    [5, 4, 3, 2, 1]
  );
  assert.deepEqual(
    rows.map((r) => r.count),
    [6, 3, 1, 0, 0]
  );
  assert.deepEqual(
    rows.map((r) => r.percent),
    [60, 30, 10, 0, 0]
  );
});

test('percents always sum to exactly 100 (largest-remainder rounding)', () => {
  // 1/3 each naively rounds to 33+33+33 = 99
  const rows = distributionRows({ 5: 1, 4: 1, 3: 1, 2: 0, 1: 0 }, 3);
  assert.equal(
    rows.reduce((sum, r) => sum + r.percent, 0),
    100
  );
  // 7-way-ish awkward split
  const rows2 = distributionRows({ 5: 3, 4: 2, 3: 1, 2: 1, 1: 0 }, 7);
  assert.equal(
    rows2.reduce((sum, r) => sum + r.percent, 0),
    100
  );
});

test('empty distribution → all zero percents, no NaN', () => {
  const rows = distributionRows({}, 0);
  assert.deepEqual(
    rows.map((r) => r.percent),
    [0, 0, 0, 0, 0]
  );
});

test('total falls back to the counts when not supplied', () => {
  const rows = distributionRows({ 5: 2, 4: 2, 3: 0, 2: 0, 1: 0 });
  assert.deepEqual(
    rows.map((r) => r.percent),
    [50, 50, 0, 0, 0]
  );
});

// ---------- Arabic labels ----------
// reviewCountLabel and soldCountLabel both moved into i18n plural keys
// (services:reviews.count_* and common:sold.count_* — see
// test/soldCount.test.js); the Arabic number-agreement forms are asserted
// through the catalogs now, not lib functions.

// ---------- formatReviewDate ----------

test('valid dates render, junk renders empty — never "Invalid Date"', () => {
  assert.notEqual(formatReviewDate('2026-03-15T10:00:00Z'), '');
  assert.equal(formatReviewDate(''), '');
  assert.equal(formatReviewDate(null), '');
  assert.equal(formatReviewDate('not-a-date'), '');
});

// ---------- reviewFormIssue ----------

test('rating must be an integer 1..5', () => {
  assert.equal(reviewFormIssue({ rating: 3 }), '');
  assert.equal(reviewFormIssue({ rating: 5, comment: 'ممتاز' }), '');
  assert.notEqual(reviewFormIssue({ rating: 0 }), '');
  assert.notEqual(reviewFormIssue({ rating: 6 }), '');
  assert.notEqual(reviewFormIssue({ rating: 2.5 }), '');
  assert.notEqual(reviewFormIssue({}), '');
});

test('comment is optional but capped at 1000 chars', () => {
  assert.equal(reviewFormIssue({ rating: 4, comment: '' }), '');
  assert.notEqual(reviewFormIssue({ rating: 4, comment: 'أ'.repeat(1001) }), '');
  assert.equal(reviewFormIssue({ rating: 4, comment: 'أ'.repeat(1000) }), '');
});
