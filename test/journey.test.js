import test from 'node:test';
import assert from 'node:assert/strict';
import { Journey } from '../src/journey.js';
import { Aircraft, KT } from '../src/physics.js';

const good = { sink: 0.6, speed: 70, runway: true, x: 0, fromAim: 60, stoppedOnRunway: true };
const taxi = (j, kt, extra = {}) => { const a = new Aircraft(); a.vel.set(0, 0, -kt / KT); for (let i = 0; i < 600; i++) j.taxi(0.1, a, { auto: false, away: 1, ...extra }); };

test('a clean flight scores full marks', () => {
  const j = new Journey(), a = new Aircraft();
  j.begin('out'); taxi(j, 18); assert.equal(j.end().score, 100);
  j.begin('takeoff'); a.vel.set(0, 0, -(a.type.vr + 8) / KT); j.takeoff(0.1, a, 1); a.onGround = false; j.takeoff(0.1, a, 0); assert.equal(j.end().score, 100);
  j.begin('flight'); j.flight(1, a); j.end();
  j.landing(good);
  j.begin('in'); taxi(j, 18); j.end();
  assert.equal(j.total().score, 100);
  assert.equal(j.rows().length, 5);
});

test('mistakes cost points and name the reason', () => {
  const j = new Journey();
  j.begin('out'); taxi(j, 45, { crossed: true });
  const r = j.end();
  assert.ok(r.score <= 20 && r.note);
  j.begin('in'); taxi(j, 15, { auto: true }); assert.equal(j.end().score, 80);
});

test('skipped phases do not count', () => {
  const j = new Journey();
  j.skip('out'); j.landing(good); j.skip('in');
  assert.equal(j.total().score, 100);
  assert.equal(new Journey().total(), null);
});
