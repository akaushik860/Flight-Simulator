import test from 'node:test';
import assert from 'node:assert/strict';
import { leverAt, stickAt, swapped, towards } from '../src/touch.js';

test('stick has a dead centre, full travel at the edge and keeps its direction', () => {
  assert.deepEqual([stickAt(0, 0, 50).x, stickAt(3, 3, 50).y], [0, 0]);
  assert.ok(Math.abs(stickAt(50, 0, 50).x - 1) < 1e-9);
  assert.ok(Math.abs(stickAt(0, -400, 50).y + 1) < 1e-9);
  const half = stickAt(25, 0, 50).x;
  assert.ok(half > 0.2 && half < 0.5, `gentle near the centre, ${half}`);
  const s = stickAt(20, 40, 50);
  assert.ok(Math.abs(s.y / s.x - 2) < 1e-9);
});

test('lever reaches both stops before the ends of its track', () => {
  assert.equal(leverAt(100, 100, 200), 1);
  assert.equal(leverAt(112, 100, 200), 1);
  assert.equal(leverAt(290, 100, 200), 0);
  assert.ok(Math.abs(leverAt(200, 100, 200) - 0.5) < 1e-9);
});

test('thrust settles where the lever is put, without hunting', () => {
  let t = 0;
  for (let i = 0; i < 240; i++) t = Math.max(0, Math.min(1, t + towards(t, 0.6) * 1.2 / 60));
  assert.ok(Math.abs(t - 0.6) < 0.01);
  assert.equal(towards(t, 0.6), 0);
  for (let i = 0; i < 60; i++) t = Math.max(0, Math.min(1, t + towards(t, 0) * 1.2 / 60));
  assert.equal(t, 0);
});

test('hints turn round with inverted controls, and only the words about the nose', () => {
  assert.equal(swapped('Raise the nose: tap ↓'), 'Raise the nose: tap ↑');
  assert.equal(swapped('Pull up gently: stick down a little, lever to 0%'), 'Pull up gently: stick up a little, lever to 0%');
  assert.equal(swapped('Floating up: stick up a little'), 'Floating up: stick down a little');
  assert.equal(swapped('Lever up to roll, stick to steer, or tap Auto taxi'), 'Lever up to roll, stick to steer, or tap Auto taxi');
  assert.equal(swapped('You steer: A and D, thrust with W and S'), 'You steer: A and D, thrust with W and S');
});
