import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Perimeter, pieces, holds } from '../src/perimeter.js';
import { Airfield, inventLayout } from '../src/airfield.js';
import { Projection, placeAirport } from '../src/geo.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../src/data/${f}.json`, import.meta.url)));
const rows = read('airports'), saved = read('layouts');

for (const code of ['VABB', 'KSFO', 'VAPO', 'EGLL', 'NZQN']) test(`${code}: the fence goes round every runway and never crosses one`, () => {
  const r = rows.find((a) => a[0] === code), pr = new Projection(r[5], r[6]), a = placeAirport(r, pr);
  const items = saved[code] ? saved[code].map((i) => ({ ...i, pts: i.pts.map(([la, lo]) => pr.toXZ(la, lo)) })) : inventLayout(a);
  const p = new Perimeter(a, items), loops = p.loops(0);
  // The best of several tries, because other work on the computer can slow one down.
  const tries = Array.from({ length: 5 }, () => { const t = performance.now(); new Perimeter(a, items).loops(0); return performance.now() - t; });
  assert.ok(Math.min(...tries) < 400, 'quick to work out');
  assert.ok(loops.length >= 1);
  for (const rw of a.runways) for (let t = 0; t <= 1; t += 0.05) assert.ok(p.inside(rw.x + rw.dx * rw.len * t, rw.z + rw.dz * rw.len * t));
  for (const l of loops) for (const q of l) for (const rw of a.runways) {
    const s = Math.min(rw.len, Math.max(0, (q.x - rw.x) * rw.dx + (q.z - rw.z) * rw.dz));
    assert.ok(Math.hypot(q.x - rw.x - rw.dx * s, q.z - rw.z - rw.dz * s) > 125);
  }
  const all = loops.flatMap((l) => pieces(l, 12, () => true));
  for (const run of all) for (let i = 1; i < run.length; i++) assert.ok(Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z) < 12.1);
  const signs = holds(a, new Airfield(a, items).lines);
  assert.ok(signs.length >= 2, `${signs.length} holding points`);
});

test('a line is cut where it may not stand', () => {
  const square = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }];
  assert.equal(pieces(square, 10, () => true).length, 1);
  assert.ok(pieces(square, 10, (x, z) => !(z === 0 && x > 30 && x < 70)).every((r) => r.every((p) => p.z !== 0 || p.x <= 30 || p.x >= 70)));
});
