// Pure rating math (lib/ratings.js): the blended storefront figure vs the
// real-reviews-only schema figure. The critical rule under test: the admin
// baseline credit NEVER leaks into schemaRating — that is what keeps the
// JSON-LD truthful (see lib/seo.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { displayRating, schemaRating } from '../lib/ratings.js';

test('displayRating: no reviews, no baseline → count 0 (UI renders no stars)', () => {
  assert.deepEqual(displayRating({ ratingSum: 0, ratingCount: 0 }), { average: 0, count: 0 });
  assert.deepEqual(displayRating({}), { average: 0, count: 0 });
  assert.deepEqual(displayRating(null), { average: 0, count: 0 });
});

test('displayRating: real reviews only', () => {
  // 4+5+5 = 14 over 3 → 4.7
  assert.deepEqual(displayRating({ ratingSum: 14, ratingCount: 3 }), { average: 4.7, count: 3 });
});

test('displayRating: baseline only', () => {
  assert.deepEqual(
    displayRating({ ratingSum: 0, ratingCount: 0, baselineRatingAverage: 4.8, baselineRatingCount: 120 }),
    { average: 4.8, count: 120 }
  );
});

test('displayRating: blend weights baseline by its count', () => {
  // (14 + 4.5×7) / 10 = 4.55 → 4.6
  const blended = displayRating({
    ratingSum: 14,
    ratingCount: 3,
    baselineRatingAverage: 4.5,
    baselineRatingCount: 7,
  });
  assert.deepEqual(blended, { average: 4.6, count: 10 });
});

test('displayRating: half-configured baseline (count without average) is ignored', () => {
  assert.deepEqual(
    displayRating({ ratingSum: 10, ratingCount: 2, baselineRatingAverage: 0, baselineRatingCount: 50 }),
    { average: 5, count: 2 }
  );
});

test('displayRating: result is clamped to [0, 5] against junk data', () => {
  assert.equal(displayRating({ ratingSum: 99, ratingCount: 3 }).average <= 5, true);
});

test('schemaRating: null with no real reviews EVEN when the baseline is set', () => {
  // The truthfulness rule: a baseline is a marketing claim, not a review —
  // JSON-LD must carry no aggregateRating at all in this state
  assert.equal(
    schemaRating({ ratingSum: 0, ratingCount: 0, baselineRatingAverage: 5, baselineRatingCount: 500 }),
    null
  );
  assert.equal(schemaRating({}), null);
});

test('schemaRating: real reviews only, baseline never blended in', () => {
  const s = schemaRating({
    ratingSum: 8,
    ratingCount: 2,
    baselineRatingAverage: 5,
    baselineRatingCount: 500,
  });
  assert.deepEqual(s, { average: 4, count: 2 });
});

test('schemaRating: division is safe and clamped to the 1..5 star range', () => {
  assert.equal(schemaRating({ ratingSum: 0, ratingCount: 0 }), null); // no /0
  // Drifted sum below the minimum possible → clamped to 1
  assert.deepEqual(schemaRating({ ratingSum: 0, ratingCount: 2 }), { average: 1, count: 2 });
  assert.deepEqual(schemaRating({ ratingSum: 99, ratingCount: 2 }), { average: 5, count: 2 });
});
