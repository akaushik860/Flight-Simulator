import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportIndex, RealGround } from '../src/geo.js';
import { Route, dubins } from '../src/route.js';
import { Autopilot } from '../src/autopilot.js';
import { Aircraft, KT, FT, DEG, steady } from '../src/physics.js';
import { TYPES } from '../src/fleet.js';

const index = new AirportIndex(JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url))));
const flat = async () => new Float32Array(65536);
const clamp = (v, l) => Math.max(-l, Math.min(l, v));

test('turn-straight-turn paths end on the target pose', () => {
  for (let i = 0; i < 400; i++) {
    const r = Math.sin(i * 12.9) * 0.5 + 0.5, a = { u: 0, v: 0, th: i }, b = { u: 6 * Math.cos(i * 2.3) * (1 + r), v: 6 * Math.sin(i * 2.3) * (1 + r), th: i * 1.7 };
    const d = dubins(a, b, 1, 1.3), end = d.th + d.s2 * d.t2;
    const u = d.c2[0] + d.s2 * d.r2 * Math.sin(end), v = d.c2[1] - d.s2 * d.r2 * Math.cos(end);
    assert.ok(Math.hypot(u - b.u, v - b.v) < 1e-6);
  }
});

const PAIRS = [['VABB', 'VAPO'], ['VABB', 'VIDP'], ['VOBL', 'VOMM'], ['LOWI', 'EDDM'], ['EGLL', 'LFPG'], ['KSFO', 'KSJC'], ['NZQN', 'NZCH'], ['NFFN', 'NSTU']];
for (const [a, b] of PAIRS) test(`${a} to ${b}: path is continuous and flyable`, () => {
  const r = new Route(index.find(a), 0, index.find(b), null, null);
  const p = r.points;
  for (let i = 1; i < p.length; i++) {
    const ds = p[i].s - p[i - 1].s;
    assert.ok(ds > 0 && ds < 700, `gap ${ds}`);
    assert.ok(Math.abs(p[i].h - p[i - 1].h) / ds < 0.11, 'slope');
    if (i > 1) assert.ok(Math.abs(((p[i].th - p[i - 1].th + 9 * Math.PI) % (2 * Math.PI)) - Math.PI) < 0.2, 'kink');
  }
  assert.ok(Math.abs(p.at(-1).h - r.end.aim.elev) < 1);
});

// Full flights: manual take-off, autopilot, manual landing from short final.
for (const [a, b, type, rough = 0] of [['VABB', 'VAPO', 'a320'], ['VABB', 'VAPO', 'a320', 1], ['VOBL', 'VOMM', 'b737'], ['VABB', 'VIDP', 'b787'], ['VOBL', 'VOMM', 'a321'], ['VABB', 'VIDP', 'a380'], ['VABB', 'VIDP', 'a380', 1], ['VABB', 'VAPO', 'atr'], ['VABB', 'VAPO', 'charter'], ['VOBL', 'VOMM', 'jet']]) {
  test(`${type} flies ${a} to ${b} and lands${rough ? ' in a storm' : ''}`, () => {
    const from = index.find(a), g = new RealGround(index, from, flat);
    const r = new Route(from, 0, index.find(b), null, null), ap = new Autopilot(), c = new Aircraft(g, TYPES[type]);
    c.reset('takeoff', g.airport.runways.flatMap((q) => q.ends)[0]);
    c.throttle = 1;
    c.rough = rough;
    c.wet = !!rough;
    let t = 0, n = 0, cross = 0, off = 0, slow = Infinity, top = 0;
    const DT = 1 / 60;
    for (; t < 9000 && !c.crashed && !c.landed; t += DT) {
      const kt = c.ias * KT;
      if (!ap.on && !ap.done) {
        c.input.pitch = kt > c.type.vr ? clamp((9 * DEG - c.pitch) * 8, 1) : 0;
        if (c.agl > 80) ap.engage(c);
      } else if (ap.on) {
        if (n++ % 2 === 0) {
          const q = ap.fly(c, r, DT * 2);
          if (q.at.s > 14000) { cross = Math.max(cross, Math.abs(q.at.cross)); off = Math.max(off, Math.abs(q.at.h + 3.4 - c.pos.y)); }
          if (c.agl > 300) slow = Math.min(slow, kt - c.type.vref);
          top = Math.max(top, c.pos.y);
          if (q.at.toGo < 2600) { ap.release(); ap.done = true; }
        }
        if (Math.hypot(c.pos.x, c.pos.z) > 60000 && c.agl > 900) {
          const ll = g.pr.toLatLon(c.pos.x, c.pos.z);
          g.recentre(ll.lat, ll.lon);
          const p = g.pr.toXZ(ll.lat, ll.lon);
          c.pos.x = p.x; c.pos.z = p.z;
          g.update(p.x, p.z);
        }
      } else if (c.onGround) { c.throttle = 0; c.input.pitch = c.input.roll = 0; c.input.brake = c.input.reverse = true; }
      else {
        g.update(c.pos.x, c.pos.z);
        const q = c.approachGuide(), want = c.agl < 15 ? 3.4 : steady(c.type, c.density, Math.max(30, c.speed)).alpha / DEG - 3 - (q?.vertical ?? 0) * 2.5;
        c.input.pitch = clamp((want * DEG - c.pitch) * 14, 1);
        c.input.roll = clamp((clamp(-(q?.lateral ?? 0) * 0.15, c.agl < 40 ? 0.03 : 0.2) - c.bank) * 4, 1);
        c.throttle = c.agl < 8 ? 0 : 0.22 + (c.type.vref + 2 - kt) * 0.03;
      }
      if (Math.round(t * 60) % 600 === 0) g.update(c.pos.x, c.pos.z);
      c.step(DT);
    }
    console.log(type, a, b, 'min', (t / 60).toFixed(1), 'cruise ft', Math.round(r.cruise * FT), 'top', Math.round(top * FT), 'max cross m', Math.round(cross), 'max height error m', Math.round(off), 'speed margin kt', Math.round(slow), c.crashed, c.landed ?? { agl: c.agl, gear: c.gearPos, ap: ap.on, at: r.locate(c.pos.x, c.pos.z, g.pr), kt: c.ias * KT, end: r.end.ident, near: g.nearest });
    assert.equal(c.crashed, null);
    assert.equal(c.landed?.name, `${b} ${r.end.ident}`);
    assert.ok(cross < 450 && off < 250 && slow > -2);
  });
}
