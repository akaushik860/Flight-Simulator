import test from 'node:test';
import assert from 'node:assert/strict';
import { Shake } from '../src/shake.js';

// Flies ten minutes and returns the largest movements.
function fly(weather, agl, extra = {}) {
  const s = new Shake(), a = { speed: 120, agl, onGround: false, hasFlown: true, gearPos: 0, vel: { y: 0 }, isPaved: () => true, ...extra };
  const max = { y: 0, roll: 0, pitch: 0 };
  let sum = 0, n = 0;
  for (let t = 0; t < 600; t += 1 / 60) {
    s.update(1 / 60, a, weather, 1);
    for (const k in max) max[k] = Math.max(max[k], Math.abs(s[k]));
    sum += s.level; n++;
  }
  return { ...max, mean: sum / n };
}

test('turbulence is felt in clear air, stronger in storms, and stays bounded', () => {
  const clear = fly(0, 9000), storm = fly(1, 9000);
  console.log('clear', clear, 'storm', storm);
  assert.ok(clear.y > 0.6 && clear.roll > 0.05);
  assert.ok(storm.mean > clear.mean + 0.2);
  assert.ok(storm.y < 4 && storm.roll < 0.3 && storm.pitch < 0.12);
});

test('the picture stays close to the true height just above the runway', () => {
  assert.ok(fly(1, 1).y < 1.2);
});

test('some clear landings are gusty and some calm; storms always are', () => {
  const s = new Shake(), air = (gust, w) => { s.gust = gust; s.t = 0; return s.air(w, 100, true); };
  assert.ok(air(0.3, 0) > air(0.9, 0) + 0.2);
  s.gust = 0.9;
  for (s.t = 0; s.t < 600; s.t++) assert.ok(s.air(0, 100, true) < 0.5);
  s.gust = 0.99;
  assert.ok(s.gusty(1) > 0.5);
});

// Rolls along the runway for `sec` seconds; `speed` is a function of time.
function roll(sec, speed, extra = {}) {
  const s = new Shake(), y = [], wing = [], a = { agl: 0, onGround: true, hasFlown: false, gearPos: 1, vel: { y: 0 }, isPaved: () => true, ...extra };
  for (let t = 0; t < sec; t += 1 / 60) { a.speed = a.ias = speed(t); s.update(1 / 60, a, 0, 1); y.push(s.y); wing.push(s.wing); }
  return { y: Math.max(...y) - Math.min(...y), wing: Math.max(...wing) - Math.min(...wing), last: wing.at(-1), all: wing };
}

test('a fast take-off roll is bumpier than taxiing', () => {
  const slow = roll(60, () => 8), fast = roll(60, () => 65);
  console.log('taxi', slow.y, slow.wing, 'roll', fast.y, fast.wing);
  assert.ok(fast.y > slow.y * 1.8 && fast.y > 0.12 && fast.y < 0.6);
});

test('wings swing slightly on the ground and keep one shape in flight', () => {
  const still = roll(20, () => 0), taxi = roll(60, () => 8), fast = roll(60, () => 65);
  assert.ok(Math.abs(still.last + 0.2) < 0.02 && still.wing < 0.05);
  console.log('taxi wing', taxi.wing, 'roll wing', fast.wing);
  assert.ok(taxi.wing > 0.12 && taxi.wing < 0.45, `${taxi.wing}`);
  assert.ok(fast.wing < 0.9, `${fast.wing}`);
  // From a storm take-off: a smooth rise, then no movement at all.
  const s = new Shake(), a = { agl: 0, onGround: true, speed: 75, ias: 75, gLoad: 1, gearPos: 0, vel: { y: 0 }, isPaved: () => true };
  let lo = 9, hi = -9;
  for (let t = 0; t < 300; t += 1 / 60) { if (t > 5) { a.onGround = false; a.agl = 3000; } a.gLoad = 1 + Math.sin(t) * 0.5; s.update(1 / 60, a, 1, 1); if (t > 12) { lo = Math.min(lo, s.wing); hi = Math.max(hi, s.wing); } }
  assert.ok(hi - lo < 0.01, `${hi - lo}`);
});

test('the wing spring stays stable with very slow frames', () => {
  const s = new Shake(), a = { agl: 0, onGround: true, speed: 60, ias: 60, gearPos: 1, vel: { y: 0 }, isPaved: () => true };
  for (let i = 0; i < 300; i++) { s.update(0.1, a, 1, 1); assert.ok(Number.isFinite(s.wing) && Number.isFinite(s.y) && Math.abs(s.y) < 1, `${s.y}`); }
});
