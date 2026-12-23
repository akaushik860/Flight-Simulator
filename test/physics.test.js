import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, KT, FT, FPM, DEG, scoreLanding } from '../src/physics.js';
import { groundHeight, FIELD_ELEV } from '../src/terrain.js';

const DT = 1 / 120;
const run = (a, secs, pilot = () => {}) => {
  for (let t = 0; t < secs && !a.crashed; t += DT) { pilot(a, t); a.step(DT); }
};
const clamp = (v, l) => Math.max(-l, Math.min(l, v));

test('parked aircraft stays put', () => {
  const a = new Aircraft();
  run(a, 5, (p) => { p.input.brake = true; });
  assert.ok(a.speed < 0.1 && a.onGround);
});

test('takes off, climbs, turns level', () => {
  const a = new Aircraft();
  a.throttle = 1;
  let lift = null;
  run(a, 60, (p) => {
    p.input.pitch = p.speed * KT > 138 ? clamp((9 * DEG - p.pitch) * 8, 1) : 0;
    if (!p.onGround && !lift) lift = { kt: p.speed * KT, z: p.pos.z };
    if (p.agl > 30) p.gearDown = false;
  });
  console.log('liftoff', lift, 'alt ft', a.agl * FT, 'kt', a.speed * KT);
  assert.equal(a.crashed, null);
  assert.ok(lift.kt > 120 && lift.kt < 165 && lift.z > -500);
  assert.ok(a.agl > 200);
  const h = a.heading;
  run(a, 1.2, (p) => { p.input.pitch = 0; p.input.roll = 1; });
  run(a, 15, (p) => { p.input.roll = 0; });
  const turned = (a.heading - h + 360) % 360;
  console.log('bank', a.bank / DEG, 'turned', turned, 'beta', a.beta / DEG);
  assert.ok(a.bank > 15 * DEG && turned > 20 && turned < 120);
  assert.ok(Math.abs(a.beta) < 3 * DEG);
});

test('flown approach lands and stops on the runway', () => {
  const a = new Aircraft();
  a.reset('approach');
  let worst = 0;
  run(a, 260, (p) => {
    if (p.landed) return;
    const g = p.approachGuide();
    if (p.onGround) {
      p.throttle = 0; p.input.pitch = 0; p.input.roll = 0;
      p.input.brake = true; p.input.reverse = true; p.spoiler = true;
      return;
    }
    p.throttle = clamp(0.22 + (70 - p.speed) * 0.05, 1);
    if (g && p.agl > 60) worst = Math.max(worst, Math.abs(g.vertical));
    const wantSink = p.agl < 14 ? -1.2 : -3.67 - (g ? g.vertical * 4 : 0);
    const wantPitch = p.pitch + (wantSink - p.vel.y) * 0.02;
    p.input.pitch = clamp((wantPitch - p.pitch) * 14, 1);
  });
  console.log('landing', a.landed, a.crashed, 'z', a.pos.z, 'worst gs', worst);
  assert.equal(a.crashed, null);
  assert.ok(a.landed && a.landed.runway && a.landed.stoppedOnRunway);
  assert.ok(worst < 1);
  assert.ok(scoreLanding(a.landed).score > 60);
});

test('hands-off approach is survivable or at least stable to 60 m', () => {
  const a = new Aircraft();
  a.reset('approach');
  let min = Infinity;
  run(a, 60, (p) => { min = Math.min(min, p.speed); });
  console.log('hands off kt', a.speed * KT, 'vs', a.vel.y * FPM, 'agl', a.agl, a.crashed);
  assert.equal(a.crashed, null);
  assert.ok(min * KT > 115);
});

test('idle climb stalls, then recovers with nose down and power', () => {
  const a = new Aircraft();
  a.reset('approach');
  a.pos.y += 1500; a.flaps = 0; a.throttle = 0;
  let stalled = false;
  run(a, 40, (p) => { p.input.pitch = p.stalled || stalled ? 0 : 1; stalled ||= p.stalled; });
  assert.ok(stalled);
  run(a, 25, (p) => { p.throttle = 1; p.input.pitch = clamp((-4 * DEG - p.pitch) * 5, 1); });
  assert.equal(a.crashed, null);
  assert.equal(a.stalled, false);
});

test('gear-up and hard landings crash', () => {
  const a = new Aircraft();
  a.reset('approach'); a.gearDown = false; a.gearPos = 0;
  a.pos.set(0, FIELD_ELEV + 6, 1000); a.vel.set(0, -2, -70);
  run(a, 5);
  assert.match(a.crashed, /gear/);
  a.reset('approach'); a.pos.set(0, FIELD_ELEV + 5, 1000); a.vel.set(0, -12, -70);
  run(a, 5);
  assert.match(a.crashed, /hard/);
});

test('an approach flown without a flare lands safely, a dive still crashes', () => {
  const a = new Aircraft();
  const near = (sink) => { a.reset('approach'); a.pos.set(0, FIELD_ELEV + 40, 1000); a.vel.set(0, -sink, -70); };
  near(6);
  run(a, 15, (p) => { p.throttle = 0.19; });
  assert.equal(a.crashed, null);
  assert.ok(a.touchdown.runway && a.touchdown.sink < 4);
  near(16);
  a.quat.setFromEuler(a.euler.set(-10 * DEG, a.euler.y, 0));
  run(a, 15);
  assert.ok(a.crashed);
});

test('approach path clears terrain', () => {
  for (const s of [1, -1]) for (let d = 0; d < 15000; d += 50) {
    const path = FIELD_ELEV + d * Math.tan(3 * DEG);
    assert.ok(groundHeight(0, s * (1200 + d)) <= path + 0.1, `at ${s * d}`);
  }
});
