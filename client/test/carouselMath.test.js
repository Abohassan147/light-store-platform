import test from 'node:test';
import assert from 'node:assert/strict';
import { pickCardTarget, deltaToAlign } from '../src/lib/carouselMath.js';

/* Card start offsets for a track aligned at card 0: pad=16 (scroll padding),
   cards 280px wide with a 16px gap → step 296. The same numbers describe RTL
   and LTR — the hook maps DOM rects into this direction-agnostic space. */
const PAD = 16;
const STEP = 296;
const alignedAt = (index, count = 6) =>
  Array.from({ length: count }, (_, i) => PAD + (i - index) * STEP);

test('one forward click moves exactly one card', () => {
  const starts = alignedAt(0);
  const target = pickCardTarget(starts, PAD, 'forward');
  assert.equal(target, 1);
  assert.equal(deltaToAlign(starts, target, PAD), STEP);
});

test('one back click moves exactly one card back', () => {
  const starts = alignedAt(2);
  const target = pickCardTarget(starts, PAD, 'back');
  assert.equal(target, 1);
  assert.equal(deltaToAlign(starts, target, PAD), -STEP);
});

test('a half-scrolled track first re-aligns to a complete card', () => {
  // User dragged 130px past card 1's aligned position
  const starts = alignedAt(1).map((s) => s - 130);
  const fwd = pickCardTarget(starts, PAD, 'forward');
  assert.equal(fwd, 2);
  // Aligning card 2 = the 166px remainder, NOT a full arbitrary step —
  // so the track never rests with half a card showing
  assert.equal(deltaToAlign(starts, fwd, PAD), STEP - 130);
  const back = pickCardTarget(starts, PAD, 'back');
  assert.equal(back, 1);
  assert.equal(deltaToAlign(starts, back, PAD), -130);
});

test('at the start, back has no target; at the end, forward has none', () => {
  assert.equal(pickCardTarget(alignedAt(0), PAD, 'back'), -1);
  // Aligned at the last card → nothing further to reveal
  assert.equal(pickCardTarget(alignedAt(5), PAD, 'forward'), -1);
  assert.equal(pickCardTarget([], PAD, 'forward'), -1);
});

test('sub-tolerance jitter (±2px) does not trigger a phantom step', () => {
  const starts = alignedAt(3).map((s) => s + 1.5);
  assert.equal(pickCardTarget(starts, PAD, 'back'), 2, 'jitter must not count card 3 as previous');
  const starts2 = alignedAt(3).map((s) => s - 1.5);
  assert.equal(pickCardTarget(starts2, PAD, 'forward'), 4, 'jitter must not re-target card 3');
});

test('works with variable card widths (measured positions, not fixed steps)', () => {
  // Mixed widths: steps of 200, 320, 240 …
  const starts = [PAD, PAD + 216, PAD + 552, PAD + 808];
  assert.equal(pickCardTarget(starts, PAD, 'forward'), 1);
  assert.equal(deltaToAlign(starts, 1, PAD), 216);
  const scrolled = starts.map((s) => s - 216); // card 1 aligned
  assert.equal(pickCardTarget(scrolled, PAD, 'forward'), 2);
  assert.equal(deltaToAlign(scrolled, 2, PAD), 336);
});
