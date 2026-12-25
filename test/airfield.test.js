import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Airfield, inventLayout, inside } from '../src/airfield.js';
import { Projection, placeAirport } from '../src/geo.js';
import { Aircraft } from '../src/physics.js';
import { TYPES } from '../src/fleet.js';
import { Taxi } from '../src/taxi.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../src/data/${f}.json`, import.meta.url)));
const rows = read('airports'), saved = read('layouts');
// The taxi line is painted on a canvas, which only a browser has.
globalThis.document ??= { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }) }) };

const near = (p, a, b) => {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
};

function field(code, index) {
  const r = rows.find((a) => a[0] === code), pr = new Projection(r[5], r[6]), a = placeAirport(r, pr);
  const items = saved[code] ? saved[code].map((i) => ({ ...i, pts: i.pts.map(([la, lo]) => pr.toXZ(la, lo)) })) : inventLayout(a, a.runways[index]);
  const paved = (x, z) => items.some((i) => (i.kind === 'apron' ? inside(i.pts, x, z) : i.kind === 'taxiway' && i.pts.some((p, k) => k && near({ x, z }, i.pts[k - 1], p) < i.width / 2)));
  return { a, paved, field: new Airfield(a, items, paved) };
}

function drive(code, ident, typeKey, steer) {
  const type = TYPES[typeKey], { a, paved, field: f } = field(code, 0), end = a.runways.flatMap((r) => r.ends).find((e) => e.ident === ident);
  const path = f.plan(end, type.span, type.length);
  assert.ok(path, 'has a taxi plan');
  const craft = new Aircraft(), flat = () => 0, taxi = new Taxi(path, type, flat);
  craft.type = type;
  craft.env = { ...craft.env, groundHeight: flat, isPaved: paved, runwayAt: () => null, isWater: () => false, hitsBuilding: () => false };
  craft.reset('takeoff', end);
  taxi.place(craft);
  craft.spool = [0, 0];
  taxi.start();
  for (let t = 0; t < 40 && taxi.engines !== 'on'; t += 1 / 60) taxi.update(craft, 1 / 60, 0, 0, false);
  assert.deepEqual(craft.spool, [1, 1]);
  taxi.push();
  let worst = 0, held = 0;
  for (let t = 0; t < 900 && taxi.phase !== 'done'; t += 1 / 60) {
    const want = steer ? steer(taxi, craft) : { want: 0, side: 0 };
    taxi.auto = !steer;
    taxi.update(craft, 1 / 60, want.want, want.side, !!want.brake);
    if (taxi.phase !== 'taxi') continue;
    craft.step(1 / 120); craft.step(1 / 120);
    if (taxi.s > 40) worst = Math.max(worst, taxi.away);
    if (!taxi.cleared && Math.abs(taxi.toHold) < 14 && craft.speed < 0.3 && ++held > 120) taxi.cleared = true;
    if (!taxi.cleared) assert.ok(taxi.toHold > -1, 'waits at the hold line');
  }
  return { phase: taxi.phase, worst, held };
}

for (const [code, ident, type] of [['VABB', '27', 'a320'], ['VABB', '09', 'b787'], ['VABB', '27', 'a380'], ['KSFO', '28R', 'a380'], ['OMDB', '12L', 'a380'], ['KSFO', '28L', 'b737'], ['VAPO', '10', 'a320'], ['VOGO', '26', 'b737']]) {
  test(`automatic taxi: ${type} at ${code} to runway ${ident}`, () => {
    const r = drive(code, ident, type);
    assert.equal(r.phase, 'done');
    assert.ok(r.held > 0 && r.worst < 9, `strayed ${r.worst.toFixed(1)} m, held ${r.held}`);
  });
}

test('pushback turns and moves smoothly from frame to frame', () => {
  for (const [code, ident, typeKey] of [['VABB', '27', 'a320'], ['VABB', '09', 'b787'], ['KSFO', '28L', 'b737'], ['VAPO', '10', 'a320'], ['VOHS', '09R', 'a320'], ['VOHS', '09R', 'a380']]) {
    const type = TYPES[typeKey], { a, field: f } = field(code, 0), end = a.runways.flatMap((r) => r.ends).find((e) => e.ident === ident);
    const path = f.plan(end, type.span, type.length), craft = new Aircraft(), taxi = new Taxi(path, type, () => 0);
    taxi.place(craft);
    taxi.engines = 'on';
    taxi.push();
    let last = null, turnJump = 0, stepJump = 0, turn = 0;
    for (let i = 0; i < 60 * 120 && taxi.phase === 'push'; i++) {
      const o = { x: craft.pos.x, z: craft.pos.z, yaw: craft.euler.y };
      taxi.update(craft, 1 / 60, 0, 0, false);
      const step = Math.hypot(craft.pos.x - o.x, craft.pos.z - o.z), w = Math.atan2(Math.sin(craft.euler.y - o.yaw), Math.cos(craft.euler.y - o.yaw)) * 180 / Math.PI;
      if (last) { turnJump = Math.max(turnJump, Math.abs(w - last.w)); stepJump = Math.max(stepJump, Math.abs(step - last.step)); }
      turn = Math.max(turn, Math.abs(w));
      last = { step, w };
    }
    console.log('push', code, ident, 'most turn per frame', turn.toFixed(3), 'jump in turn', turnJump.toFixed(3), 'deg, jump in step', (stepJump * 100).toFixed(2), 'cm');
    assert.equal(taxi.phase, 'taxi');
    assert.ok(turn < 0.14, `${turn}`);
    assert.ok(turnJump < 0.03 && stepJump < 0.01, `${turnJump} ${stepJump}`);
  }
});

test('a person with on and off keys can follow the line', () => {
  const r = drive('VABB', '27', 'a320', (taxi, craft) => {
    const p = taxi.path.pts[Math.min(taxi.path.pts.length - 1, Math.floor((taxi.s + 22) / 6))] , e = Math.atan2(-(p.x - craft.pos.x), -(p.z - craft.pos.z)) - craft.euler.y, w = Math.atan2(Math.sin(e), Math.cos(e));
    const wait = !taxi.cleared && taxi.toHold < 60, stop = !taxi.cleared && taxi.toHold < 11;
    const top = wait ? 2.5 : Math.abs(taxi.turn(craft, 60)) > 0.3 ? 5 : 9;
    return { want: stop ? -1 : top > craft.speed + 0.5 ? 1 : top < craft.speed - 0.5 ? -1 : 0, side: w > 0.12 ? -1 : w < -0.12 ? 1 : 0, brake: stop };
  });
  assert.equal(r.phase, 'done');
  assert.ok(r.worst < 14, `strayed ${r.worst.toFixed(1)} m, held ${r.held}`);
});

for (const [code, ident, type, far] of [['VABB', '27', 'a320', 1700], ['VABB', '27', 'a380', 2000], ['VOHS', '09R', 'a380', 2300], ['OMDB', '12L', 'a380', 2300], ['VABB', '09', 'b787', 1900], ['KSFO', '28L', 'b737', 1500], ['VAPO', '10', 'a320', 1600], ['VOHS', '09R', 'a320', 2000], ['LOWI', '26', 'a320', 1300], ['NZQN', '23', 'a320', 1500], ['VAPO', '28', 'b737', 2450]]) {
  test(`taxi to parking: ${type} at ${code} after landing on ${ident}`, () => {
    const T = TYPES[type], { a, paved, field: f } = field(code, 0), end = a.runways.flatMap((r) => r.ends).find((e) => e.ident === ident);
    const craft = new Aircraft();
    craft.type = T;
    craft.env = { ...craft.env, groundHeight: () => 0, isPaved: paved, runwayAt: () => null, isWater: () => false, hitsBuilding: () => false };
    craft.reset('takeoff', end);
    craft.pos.set(end.x + end.dx * far, 3.4, end.z + end.dz * far);
    craft.vel.set(end.dx * 15, 0, end.dz * 15);
    const path = f.arrival(craft.pos, end, T.span, T.length);
    assert.ok(path, 'has a path');
    const taxi = new Taxi(path, T, () => 0);
    taxi.auto = true;
    let worst = 0, t = 0;
    for (; t < 900 && taxi.phase === 'taxi'; t += 1 / 60) {
      taxi.update(craft, 1 / 60, 0, 0, false);
      if (taxi.phase !== 'taxi') break;
      craft.step(1 / 120); craft.step(1 / 120);
      worst = Math.max(worst, taxi.away);
      assert.ok(!f.buildings.some((b) => inside(b.pts, craft.pos.x, craft.pos.z)), 'keeps clear of buildings');
    }
    const p = path.pts.at(-1), miss = Math.hypot(craft.pos.x - p.x, craft.pos.z - p.z), turn = Math.abs(Math.atan2(Math.sin(craft.euler.y - path.stand.yaw), Math.cos(craft.euler.y - path.stand.yaw)));
    console.log(code, ident, 'length', Math.round(path.length), 'turned', path.turned, 'secs', Math.round(t), 'strayed', worst.toFixed(1), 'miss', miss.toFixed(1), 'angle', turn.toFixed(2));
    assert.equal(taxi.phase, 'dock');
    assert.ok(worst < 14 && miss < 7 && turn < 0.4);
    for (let k = 0; k < 900 && taxi.phase !== 'done'; k++) taxi.update(craft, 1 / 60, 0, 0, false);
    assert.equal(taxi.phase, 'done');
    assert.deepEqual(craft.spool, [0, 0]);
  });
}

test('every generated layout leads to its runway', () => {
  for (let i = 0; i < rows.length; i += 60) {
    const a = placeAirport(rows[i], new Projection(rows[i][5], rows[i][6]));
    a.runways.forEach((rw, k) => {
      if (rw.len < 1700) return;
      const { field: f, a: b } = field(a.code, k);
      if (saved[a.code]) return;
      for (const e of b.runways[k].ends) {
        const p = f.plan(e, 34, 38);
        assert.ok(p && p.runwayStart < rw.len / 2, `${a.code} ${e.ident}`);
      }
    });
  }
});

test('full taxi thrust settles near 25 kt', () => {
  for (const type of Object.values(TYPES)) {
    const a = new Aircraft();
    a.type = type; a.taxiing = true; a.throttle = 0.3;
    for (let t = 0; t < 60; t += 1 / 120) { a.throttle = 0.3; a.step(1 / 120); }
    assert.ok(a.speed * 1.944 > 20 && a.speed * 1.944 < 28, `${a.speed * 1.944} kt`);
  }
});
