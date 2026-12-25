import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, KT, FPM, DEG } from '../src/physics.js';
import { LEVELS, windOver, gustiness } from '../src/levels.js';
import { TYPES } from '../src/fleet.js';

const DT = 1 / 120, clamp = (v, l) => Math.max(-l, Math.min(l, v));
function plane(level, type = 'a320', side = 1) {
  const a = new Aircraft(undefined, TYPES[type]), l = LEVELS[level], w = windOver(a.env.runways[0].ends[0], l, side, a.type);
  a.wind.set(w.x, 0, w.z);
  a.skill = l;
  a.rough = l.base;
  a.still = a.wind.clone();
  return a;
}
const blow = (a, t) => { const l = a.skill; if (l.wind) a.wind.copy(a.still).multiplyScalar(gustiness(t, l.veer, a.agl)); };

test('the wind over a runway comes from the side that is announced', () => {
  const end = { dx: 0, dz: -1 };
  const left = windOver(end, LEVELS.hard, 1, TYPES.a320), right = windOver(end, LEVELS.hard, -1, TYPES.a320);
  assert.ok(left.x > 0 && right.x < 0 && left.z > 0 && right.z > 0);
  assert.ok(Math.abs(Math.hypot(left.x, left.z) * KT - LEVELS.hard.wind) < 0.5);
  assert.equal(Math.hypot(...Object.values(windOver(end, LEVELS.medium, 1, TYPES.a320))), 0);
});

// A capable pilot: keeps the track with bank, the path with pitch, then flares and kicks the nose straight.
function land(level, type, side) {
  const a = plane(level, type, side), l = LEVELS[level];
  a.reset('approach', undefined, 5500);
  assert.ok(Math.abs(a.ias * KT - a.type.vref - 3) < 3.5, 'starts at the right airspeed');
  assert.ok(Math.abs(a.slip) < 16 * DEG);
  let off = 0;
  for (let t = 0; t < 200 && !a.crashed && !a.landed; t += DT) {
    blow(a, t);
    if (a.onGround) {
      a.throttle = 0; a.input.pitch = a.input.roll = 0; a.input.brake = true; a.spoiler = true;
      const x = a.pos.x, want = clamp(x * 0.012, 0.12);
      a.input.yaw = clamp((a.euler.y - want) * 14, 1);
      off = Math.max(off, Math.abs(x));
      a.step(DT);
      continue;
    }
    const g = a.approachGuide(), low = a.agl < 13 * a.type.vref / 138;
    const bank = clamp(-a.pos.x * 0.004 - a.vel.x * 0.035, low ? 4 * DEG : 18 * DEG);
    a.input.roll = clamp((bank - a.bank) * 4, 1);
    a.input.yaw = low ? clamp(a.euler.y * 9, 1) : 0;
    const sink = low ? -0.8 - a.agl * 0.17 : -Math.tan(3 * DEG) * a.speed - (g ? g.vertical * 3.5 : 0);
    a.input.pitch = clamp((a.alpha + Math.asin((sink + (sink - a.vel.y) * 0.8) / a.airspeed) - a.pitch) * 9, 1);
    a.throttle = a.agl < 3 ? 0 : clamp(0.25 + (a.type.vref + 5 - a.ias * KT) * 0.04, 1);
    a.step(DT);
  }
  return Object.assign(a, { off });
}
for (const level of Object.keys(LEVELS)) for (const type of Object.keys(TYPES)) test(`${level}: a good pilot lands the ${type} with the wind from either side`, () => {
  for (const side of [1, -1]) {
    const a = land(level, type, side);
    console.log(level, type, side, a.crashed ?? `sink ${Math.round((a.touchdown?.sink ?? 0) * FPM)} at x ${a.touchdown?.x.toFixed(1)}, furthest off ${a.off.toFixed(1)}`);
    assert.equal(a.crashed, null);
    assert.ok(a.landed?.runway && a.landed.stoppedOnRunway);
  }
});

test('without a flare the ground is kinder on easier levels', () => {
  const result = {};
  for (const level of Object.keys(LEVELS)) {
    const a = plane(level);
    a.wind.set(0, 0, 0);
    a.rough = 0;
    a.reset('approach', undefined, 3000);
    for (let t = 0; t < 90 && !a.touchdown && !a.crashed; t += DT) a.step(DT);
    result[level] = a.crashed ?? a.touchdown.sink;
  }
  console.log(result);
  assert.ok(result.easy < result.medium && result.medium < result.hard && /hard/.test(result.legend));
});

test('a crosswind pushes the take-off roll off line until the pilot steers', () => {
  const roll = (level, steer) => {
    const a = plane(level);
    a.throttle = 1;
    let most = 0;
    for (let t = 0; t < 60 && a.ias * KT < a.type.vr && !a.crashed; t += DT) {
      a.input.yaw = steer ? clamp((a.euler.y - clamp(a.pos.x * 0.01, 0.1)) * 12, 1) : 0;
      a.step(DT);
      most = Math.max(most, Math.abs(a.pos.x));
    }
    return most;
  };
  const drift = Object.fromEntries(Object.keys(LEVELS).map((l) => [l, [roll(l, false), roll(l, true)].map((v) => +v.toFixed(1))]));
  console.log(drift);
  assert.equal(drift.medium[0], 0);
  assert.ok(drift.hard[0] > 15 && drift.legend[0] > drift.hard[0]);
  assert.ok(drift.hard[1] < 5 && drift.legend[1] < 8);
});
