import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportIndex, RealGround } from '../src/geo.js';
import { Route } from '../src/route.js';
import { Autopilot } from '../src/autopilot.js';
import { Aircraft } from '../src/physics.js';
import { TYPES, LIVERIES } from '../src/fleet.js';
import { Sky, ROOM, AROUND } from '../src/sky.js';
import { mixWeather, TIMES, WEATHER } from '../src/conditions.js';
import { challenge, record, standing, CHALLENGES } from '../src/daily.js';
import { cardText } from '../src/card.js';
import { arriving } from '../src/store.js';
import { Journey } from '../src/journey.js';

const index = new AirportIndex(JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url))));
const saved = JSON.parse(readFileSync(new URL('../src/data/layouts.json', import.meta.url)));
const flat = async () => new Float32Array(65536);

test('weather grows smoothly from clear to a storm', () => {
  const clear = mixWeather(0, 0), storm = mixWeather(1, 1);
  assert.equal(clear.cover + clear.rain + clear.storm + clear.rough, 0);
  for (const k of ['cover', 'rain', 'storm', 'rough', 'dim']) assert.ok(Math.abs(storm[k] - WEATHER.storm[k]) < 1e-9, k);
  let was = clear;
  for (let k = 0.02; k <= 1; k += 0.02) { const w = mixWeather(k, 0); assert.ok(w.cover - was.cover < 0.05 && w.rain >= was.rain && w.fog[1] <= was.fog[1]); was = w; }
});

for (const around of [false, true]) test(`autopilot takes a flight ${around ? 'around' : 'through'} a storm`, () => {
  const from = index.find('VABB'), g = new RealGround(index, from, flat), r = new Route(from, 0, index.find('VAPO'), null, null), ap = new Autopilot(), c = new Aircraft(g, TYPES.a320), sky = new Sky();
  sky.start({ route: r, pr: g.pr, kind: 'storm', random: () => 0.6 });
  const s = 20000, p = r.at(s, g.pr);
  assert.ok(sky.cells[0].s - s > ROOM);
  c.pos.set(p.x, p.h + 3.4, p.z); c.vel.set(Math.cos(p.th) * 125, 0, Math.sin(p.th) * 125);
  c.euler.set(0.04, -p.th - Math.PI / 2, 0); c.quat.setFromEuler(c.euler);
  Object.assign(c, { onGround: false, hasFlown: true, gearDown: false, gearPos: 0, flaps: 0, flapPos: 0, throttle: 0.6, engine: 0.6 });
  ap.engage(c);
  let bank = 0, low = Infinity, cross = 0, at;
  for (let i = 0; i < 120 * 900; i++) {
    if (i % 4 === 0) at = ap.fly(c, r, 1 / 30).at;
    if (i % 12 === 0) { const w = sky.step(0.1, c, g.pr); c.gusts = w.storm; c.rough = w.rough; }
    if (around && i === 1200) { r.points = r.bypass(at.s + 1200, sky.cells[0].s, 1, AROUND); assert.ok(r.points); }
    c.step(1 / 120);
    bank = Math.max(bank, Math.abs(c.bank)); low = Math.min(low, c.agl); cross = Math.max(cross, Math.abs(at.cross));
    if (c.crashed || at.toGo < 26000) break;
  }
  assert.equal(c.crashed, null);
  assert.equal(sky.outcome, around ? 'around' : 'through');
  assert.ok(sky.peak > 0.6 !== around && bank < 1 && low > 150 && cross < 1500, `${sky.peak} ${bank} ${low} ${cross}`);
});

test('new players never meet bad weather on the way down', () => {
  const from = index.find('VABB'), g = new RealGround(index, from, flat), r = new Route(from, 0, index.find('VAPO'), null, null), end = r.at(r.total, g.pr), sky = new Sky();
  for (let i = 0; i < 300; i++) {
    sky.start({ route: r, pr: g.pr });
    for (const c of sky.cells) { const p = g.pr.toXZ(c.lat, c.lon); assert.ok(Math.hypot(p.x - end.x, p.z - end.z) > c.edge + 5000); }
    sky.start({ approach: true });
    assert.equal(sky.base, 0);
  }
});

test('daily challenges use saved airports, and streaks count days in a row', () => {
  for (let d = 0; d < CHALLENGES; d++) {
    const c = challenge(d);
    assert.ok(saved[c.from] && index.find(c.from) && TYPES[c.type] && LIVERIES[c.livery] && TIMES[c.time] && WEATHER[c.weather], c.name);
  }
  let r = record(null, 10, 60);
  r = record(r, 10, 50);
  assert.deepEqual(r, { day: 10, best: 60, streak: 1 });
  r = record(r, 11, 70);
  assert.equal(r.streak, 2);
  assert.deepEqual(standing(r, 12), { best: null, streak: 2 });
  assert.deepEqual(standing(r, 13), { best: null, streak: 0 });
  assert.equal(record(r, 14, 40).streak, 1);
});

test('the share card tells what happened', () => {
  assert.match(cardText({ score: 87, grade: 'Good flight', place: 'Mumbai to Pune' }).message, /87\/100 flying Mumbai to Pune in/);
  assert.match(cardText({ score: null, place: '' }).message, /^I landed safely in/);
});

test('storm bumps cost no points, and the bonus never passes 100', () => {
  const j = new Journey(), a = { gLoad: 2, bank: 0.8, ias: 120, gearPos: 0, agl: 3000 };
  j.begin('flight');
  for (let i = 0; i < 600; i++) j.flight(0.1, a, 0, true);
  assert.equal(j.now, 100);
  j.end();
  j.bonus = 10;
  assert.equal(j.total().score, 100);
});

test('scores from the old address are taken over, nonsense is not', () => {
  const link = (o) => `#from=${encodeURIComponent(JSON.stringify(o))}`, daily = { day: 20810, best: 67, streak: 3 };
  assert.deepEqual(arriving(link({ daily, landings: 4 })), { daily, landings: 4 });
  assert.deepEqual(arriving(link({ daily: null, landings: null })), {});
  assert.deepEqual(arriving(link({ daily: { day: 1, best: 900, streak: 1 }, landings: '<b>' })), {});
  assert.deepEqual(arriving('#from=%7Bbroken'), {});
});
