import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, KT, FPM } from '../src/physics.js';
import { advise, thrustFor } from '../src/coach.js';
import { TYPES } from '../src/fleet.js';

const DT = 1 / 120, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// A beginner who does only what the advice says, with slow reactions and uneven taps, at the game's quick pace.
function beginner({ type = 'a320', lag = 0.7, tap = 0.25, seed = 1, tidy = false, rough = 0, push = 0 }) {
  let s = seed * 7919;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const a = new Aircraft(undefined, TYPES[type]);
  a.reset('approach', undefined, 5500);
  a.rough = rough;
  a.pos.x += push;
  if (tidy) { a.flaps = a.flapPos = 1; a.gearDown = false; a.gearPos = 0; }
  const memo = {};
  a.asked = 0;
  let real = 0, next = 0, key = 0, until = 0, side = 0, sideEnd = 0, want = a.throttle;
  while (!a.crashed && !a.touchdown && real < 120) {
    const g = a.approachGuide(), agl = a.agl;
    let rate = 1 + 1.3 * clamp((agl - 30) / 70, 0, 1);
    if (g) rate = Math.min(rate, 1 + 1.3 * clamp((g.dist - 1100) / 700, 0, 1));
    const soft = 1 / Math.sqrt(rate);
    if (real >= next) {
      next = real + lag * (0.7 + 0.6 * rnd());
      const was = memo.move, tip = advise(a, g, memo), press = tap * (0.6 + 0.8 * rnd());
      if (memo.move && memo.move !== was) a.asked++;
      const flare = agl < 22 && (!g || g.dist < 700);
      if (flare) {
        want = 0;
        if (a.vel.y < -2.4) { key = 1; until = real + press; } else if (a.vel.y > 0.3 && agl > 3) { key = -1; until = real + press; }
      } else if (tip) {
        if (tip.do === 'gear') a.gearDown = true;
        if (tip.do === 'flaps') a.flaps++;
        if (tip.do === 'up' || tip.do === 'down') { key = tip.do === 'up' ? 1 : -1; until = real + press; }
        if (tip.do === 'turn' || tip.do === 'level') { side = tip.right ? 1 : -1; sideEnd = real + press; }
        if (tip.less !== undefined || tip.do === 'slow') want = tip.thrust;
      }
    }
    a.input.pitch = real < until ? key * soft : 0;
    a.input.roll = real < sideEnd ? side * soft : 0;
    a.throttle += clamp(want - a.throttle, -0.45 * DT / rate, 0.45 * DT / rate);
    a.step(DT);
    real += DT / rate;
  }
  return a;
}

for (const type of Object.keys(TYPES)) {
  test(`${type}: following the advice lands on the runway`, () => {
    const cases = { quick: {}, slow: { lag: 1.1, tap: 0.4 }, heavy: { lag: 0.9, tap: 0.6 }, 'gear and flaps up': { tidy: true }, rain: { rough: 0.3 }, 'off to the side': { push: 150 } };
    for (const [name, o] of Object.entries(cases)) {
      let good = 0, sink = 0, asked = 0;
      const bad = {};
      for (let seed = 1; seed <= 30; seed++) {
        const a = beginner({ type, seed, ...o });
        asked += a.asked;
        if (!a.crashed && a.touchdown?.runway) { good++; sink += a.touchdown.sink * FPM; } else { const why = a.crashed?.split(':')[0] ?? (a.touchdown ? 'off the runway' : 'in the air'); bad[why] = (bad[why] ?? 0) + 1; }
      }
      console.log(type, name, `${good}/30`, 'mean sink', Math.round(sink / good), 'thrust changes', (asked / 30).toFixed(1), JSON.stringify(bad));
      assert.ok(good >= 24, `${name}: ${good} of 30`);
      assert.ok(asked / 30 < 9, `${name}: asked for new thrust ${(asked / 30).toFixed(1)} times a landing`);
    }
  });

  test(`${type}: left alone it stays near the path, and the thrust asked for holds the speed`, () => {
    const a = new Aircraft(undefined, TYPES[type]);
    a.reset('approach', undefined, 5500);
    assert.ok(Math.abs(thrustFor(a) - a.throttle) < 0.06);
    for (let t = 0; t < 40; t += DT) a.step(DT);
    const g = a.approachGuide();
    console.log(type, 'after 40 s: off path', g.vertical.toFixed(2), 'deg, kt', Math.round(a.ias * KT));
    assert.ok(Math.abs(g.vertical) < 0.6 && Math.abs(a.ias * KT - a.type.vref - 3) < 8);
  });
}

test('advice stops once the aircraft is on its way back', () => {
  const a = new Aircraft();
  a.reset('approach', undefined, 5500);
  a.pos.y -= 40;
  assert.equal(advise(a).do, 'up');
  a.euler.x += 0.07; a.quat.setFromEuler(a.euler); a.vel.y = 0;
  assert.equal(advise(a).do === 'up', false);
  a.gearDown = false;
  assert.equal(advise(a).do, 'gear');
});
