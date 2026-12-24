import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportIndex, RealGround, Projection } from '../src/geo.js';
import { distanceTo, profile } from '../src/runway.js';
import { Aircraft, KT, DEG } from '../src/physics.js';

const index = new AirportIndex(JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url))));
// Rough made-up elevation that disagrees with the published runway heights.
const roughAt = (base) => async () => Float32Array.from({ length: 65536 }, (_, i) => base + 25 * Math.sin(i * 0.7));
const rough = roughAt(700);

test('projection round-trips and keeps scale', () => {
  const p = new Projection(47.26, 11.34), q = p.toXZ(47.3, 11.5), r = p.toLatLon(q.x, q.z);
  assert.ok(Math.abs(r.lat - 47.3) < 1e-9 && Math.abs(r.lon - 11.5) < 1e-9);
  assert.ok(q.z < 0 && q.x > 0);
  assert.ok(Math.abs(-q.z - 0.04 * 111195) < 20);
});

test('search finds airports by code, city and name', () => {
  assert.equal(index.search('LOWI')[0][0], 'LOWI');
  assert.equal(index.search('bom')[0][0], 'VABB');
  assert.equal(index.search('innsbruck')[0][0], 'LOWI');
  assert.ok(index.search('london').some((r) => r[0] === 'EGLL'));
  assert.equal(index.search('zurich')[0][0], 'LSZH');
});

test('every runway has a sane length, slope and direction', () => {
  let steep = 0, n = 0;
  for (const r of index.rows) {
    const g = new RealGround(index, r, rough);
    for (const rw of g.airport.runways) {
      n++;
      assert.ok(rw.len > 500 && rw.len < 6500, `${r[0]} length ${rw.len}`);
      if (Math.abs(rw.e2 - rw.e1) / rw.len > 0.04) steep++;
      const want = parseInt(rw.ends[0].ident, 10) * 10, got = -rw.ends[0].yaw / DEG;
      assert.ok(Math.abs(((got - want + 900) % 360) - 180) < 51, `${r[0]} ${rw.ends[0].ident} ${got}`);
    }
  }
  console.log('runways', n, 'steeper than 4%', steep);
});

for (const code of ['LOWI', 'VABB', 'KSFO', 'EHAM', 'EGLL']) {
  test(`${code}: runways are level ground and every end allows take-off`, async () => {
    const g = new RealGround(index, index.find(code), roughAt(index.find(code)[7]));
    await g.elevation.loadAround(0, 0, 9000);
    for (const rw of g.airport.runways) {
      let last = null;
      for (let s = 0; s <= rw.len; s += 20) {
        const h = g.height(rw.x + rw.dx * s, rw.z + rw.dz * s);
        assert.equal(g.nearest, 0);
        assert.ok(Math.abs(h - profile(rw, s)) < 8);
        if (last !== null) assert.ok(Math.abs(h - last) < 1.6, `step ${h - last}`);
        last = h;
      }
      for (const end of rw.ends) {
        if (rw.len < 2000) continue;
        const a = new Aircraft(g);
        a.reset('takeoff', end);
        assert.ok(distanceTo(rw, a.pos.x, a.pos.z) === 0);
        a.throttle = 1;
        for (let t = 0; t < 45 && !a.crashed; t += 1 / 60) {
          a.input.pitch = a.speed * KT > 138 ? Math.max(-1, Math.min(1, (9 * DEG - a.pitch) * 8)) : 0;
          a.step(1 / 60);
        }
        assert.equal(a.crashed, null, `${code} ${end.ident}`);
        assert.ok(a.agl > 5 && !a.onGround, `${code} ${end.ident} agl ${a.agl}`);
      }
    }
  });
}

test('false pits in the elevation data do not crash a taxiing aircraft; the real sea still does', async () => {
  // Everything reads 20 m below the sea, as parts of Dubai airport do.
  const at = async (code, depth) => { const g = new RealGround(index, index.find(code), async () => new Float32Array(65536).fill(depth)); await g.elevation.loadAround(0, 0, 9000); return g; };
  const beside = (g, d) => { for (let x = -9000; x <= 9000; x += 50) for (let z = -9000; z <= 9000; z += 50) { g.height(x, z); if (Math.abs(g.nearest - d) < 40) return { x, z }; } };
  const g = await at('OMDB', -20), far = beside(g, 2000);
  assert.equal(g.isWater(far.x, far.z), true, 'the open sea');
  g.layouts.set('OMDB', { paved: (x, z) => Math.hypot(x - far.x, z - far.z) < 10, hits: () => false });
  assert.equal(g.isWater(far.x, far.z), false, 'paving'); assert.equal(g.isWater(far.x + 60, far.z), false, 'grass beside the paving');
  assert.equal(g.isWater(far.x + 100, far.z), true, 'sea beside the paving');
  const low = await at('EHAM', -4), spot = beside(low, 900);
  assert.equal(low.isWater(spot.x, spot.z), false, 'land below sea level at Amsterdam');
  const bay = await at('KSFO', -5), off = beside(bay, 600);
  assert.equal(bay.isWater(off.x, off.z), true, 'the bay beside San Francisco');
});
