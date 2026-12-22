import test from 'node:test';
import assert from 'node:assert/strict';
import { Ptu, BEAT, BARKS } from '../src/ptu.js';

const run = (p, sec, phase, speed) => { let n = 0; for (let t = 0; t < sec; t += 1 / 60) if (p.update(1 / 60, phase, speed)) n++; return n; };

test('the pump runs once per flight, only while taxiing, for five to six seconds', () => {
  const p = new Ptu();
  assert.equal(run(p, 60, 'gate', 0) + run(p, 60, 'push', 2) + run(p, 60, 'taxi', 0), 0);
  assert.equal(run(p, 300, 'taxi', 8), 1);
  assert.equal(run(p, 300, 'taxi', 8) + run(p, 20, 'parked', 0), 0);
  assert.ok(BARKS * BEAT >= 5 && BARKS * BEAT <= 6);
});

test('it runs on the way to the stand when the first taxi was skipped', () => {
  const p = new Ptu();
  assert.equal(run(p, 3, 'taxi', 5), 0);
  assert.equal(run(p, 60, 'taxi', 5), 1);
});
