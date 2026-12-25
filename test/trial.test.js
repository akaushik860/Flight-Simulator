import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportIndex, RealGround } from '../src/geo.js';
import { Aircraft, DEG, KT, FT } from '../src/physics.js';
import { TYPES, LIVERIES } from '../src/fleet.js';
import { LEVELS, windOver, gustiness } from '../src/levels.js';
import { TIMES, WEATHER } from '../src/conditions.js';
import { challenge, dailyLevel, START, CHALLENGES, KINDS } from '../src/daily.js';
import { Trial } from '../src/trial.js';
import { scoreTask, PARTS } from '../src/scoring.js';

const index = new AirportIndex(JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url))));
const saved = JSON.parse(readFileSync(new URL('../src/data/layouts.json', import.meta.url)));
const flat = async () => new Float32Array(65536), DT = 1 / 120, clamp = (v, l) => Math.max(-l, Math.min(l, v));

// Flies one challenge with `pilot(aircraft, trial)`, null for hands off.
function fly(day, pilot) {
  const c = challenge(day), type = TYPES[c.type], g = new RealGround(index, index.find(c.from), flat), end = g.airport.runways[0].ends[0];
  const a = new Aircraft(g, type), l = dailyLevel(c), w = windOver(end, l, Math.sign(c.wind) || 1, type), W = WEATHER[c.weather];
  a.skill = l; a.wind.set(w.x, 0, w.z); a.wet = W.rain > 0; a.rough = Math.min(1, W.rough * l.air + l.base); a.gusts = W.storm * l.gusts;
  a.reset(c.kind === 'takeoff' ? 'takeoff' : 'approach', end, 5500);
  const t = new Trial(c, end, type);
  t.place(a);
  assert.ok(Number.isFinite(a.pos.x + a.vel.x + a.throttle), c.name);
  let time = 0;
  for (; time < 400 && !t.done && !a.crashed && !a.landed; time += DT) {
    const k = gustiness(time, l.veer, a.agl);
    a.wind.set(w.x * k, 0, w.z * k);
    pilot?.(a, t);
    a.step(DT);
    t.step(DT, a);
    if (t.kind === 'landing' && a.onGround && a.touchdown && a.speed < 15.5) t.landed({ ...a.touchdown, stoppedOnRunway: !!g.runwayAt(a.pos.x, a.pos.z) });
  }
  return { c, t, a, time, result: a.crashed ? null : t.result };
}

const headingOff = (a, yaw) => Math.atan2(Math.sin(a.euler.y - yaw), Math.cos(a.euler.y - yaw));
// Capable, not perfect: the same corrections a practised player makes.
function pilot(a, t) {
  const e = t.end, off = t.side(a), drift = a.vel.x * -e.dz + a.vel.z * e.dx, kt = a.ias * KT, h = t.height(a);
  const climbTo = (speed) => { a.input.pitch = clamp((Math.max(0.12, clamp((kt - speed) * 0.02 + 0.2, 0.36)) - a.pitch) * 6, 1); };
  const steer = (most) => { a.input.roll = clamp((clamp(-off * 0.004 - drift * 0.035, most) - a.bank) * 4, 1); a.input.yaw = 0; };
  const roll = () => { a.input.roll = 0; a.input.yaw = clamp((headingOff(a, e.yaw) - clamp(off * 0.012, 0.12)) * 14, 1); };
  if (t.kind === 'takeoff') {
    a.throttle = 1;
    if (a.onGround) { roll(); a.input.pitch = kt > a.type.vr - 2 ? 1 : 0; return; }
    if (h > 3 && a.gearDown) a.toggleGear();
    climbTo(t.speed); steer(0.3); return;
  }
  if (t.kind === 'goaround' && t.called) { a.throttle = 1; if (h > t.low + 3 && a.gearDown) a.toggleGear(); a.flaps = h > 120 ? 1 : 2; climbTo(t.speed); steer(0.3); return; }
  if (t.kind === 'turbulence') {
    const up = t.top - h;
    a.input.pitch = clamp((clamp(up * 0.12, 5) - a.vel.y) * 0.25, 1);
    a.input.roll = clamp((clamp(headingOff(a, e.yaw) * 1.2, 0.3) - a.bank) * 4, 1);
    a.throttle = clamp(0.35 + (t.speed - kt) * 0.04, 1);
    return;
  }
  if (a.onGround) { a.throttle = 0; a.input.pitch = 0; a.input.brake = true; a.spoiler = true; return roll(); }
  if (!a.gearDown) a.toggleGear();
  a.flaps = 3;
  const dist = -((a.pos.x - e.aim.x) * e.dx + (a.pos.z - e.aim.z) * e.dz), slow = Math.max(0.45, a.type.vref / 138), low = h < 13 * slow, want = (dist - 330 * slow) * Math.tan(3 * DEG);
  a.input.roll = clamp((clamp(-off * 0.004 - drift * 0.035, low ? 0.07 : 0.31) - a.bank) * 4, 1);
  a.input.yaw = low ? clamp(headingOff(a, e.yaw) * 9, 1) : 0;
  const sink = low ? -0.35 - h * 0.2 : -Math.tan(3 * DEG) * a.speed - clamp((h - want) * 0.09, 4);
  a.input.pitch = clamp((a.alpha + Math.asin(clamp((sink + (sink - a.vel.y) * 0.8) / a.airspeed, 0.5)) - a.pitch) * 9, 1);
  a.throttle = h < 1.5 ? 0 : clamp(0.25 + (a.type.vref + 4 - kt) * 0.04, 1);
}

test('every challenge can be flown well, and leaving the controls alone never pays', () => {
  const wrong = [];
  for (let i = 0; i < CHALLENGES; i++) {
    const good = fly(START + i, pilot), none = fly(START + i, null), fifth = fly(START + i, (a) => { a.throttle = a.onGround && a.hasFlown ? 0 : 0.2; a.input.brake = a.onGround && a.hasFlown; });
    const { c } = good, idle = [none, fifth].map((x) => x.result?.score ?? 0);
    console.log(`${c.kind} ${c.type} ${c.name}: ${good.result ? `${good.result.score} ${JSON.stringify(good.result.r)}` : good.a.crashed ?? good.t.failed ?? 'unfinished'} in ${Math.round(good.time)} s; hands off ${idle.join(', ')}`);
    if (!(good.result?.score >= 58)) wrong.push(c.name);
    if (good.result?.score > 97) wrong.push(`${c.name}: too easy`);
    if (Math.max(...idle) > 30) wrong.push(`${c.name}: hands off scores ${idle}`);
  }
  assert.deepEqual(wrong, []);
});

test('challenges are complete, saved with the game, and change over on one day', () => {
  for (let d = START; d < START + CHALLENGES; d++) {
    const c = challenge(d);
    assert.ok(c.task && KINDS[c.kind] && PARTS[c.kind] && saved[c.from] && index.find(c.from) && TYPES[c.type] && LIVERIES[c.livery] && TIMES[c.time] && WEATHER[c.weather], c.name);
    if (d > START) assert.notDeepEqual([c.kind, c.from], [challenge(d - 1).kind, challenge(d - 1).from]);
  }
  assert.equal(challenge(START - 1).name, 'Land in a Mumbai monsoon storm');
  assert.ok(!challenge(START - 1).task);
  assert.equal(new Set(Array.from({ length: CHALLENGES }, (_, i) => challenge(START + i).kind)).size, 4);
  assert.equal(dailyLevel(challenge(START - 1)), LEVELS.medium);
});

test('scores: strict, never above 100, and only for possible figures', () => {
  const perfect = { sink: 20, aim: 0, off: 0, away: 0 };
  assert.equal(scoreTask('landing', perfect).score, 100);
  // What landing without a flare used to give: more than 60.
  assert.ok(scoreTask('landing', { ...perfect, sink: 430, aim: 380, off: 1 }).score < 40);
  assert.ok(scoreTask('landing', { ...perfect, sink: 90 }).place < scoreTask('landing', { ...perfect, sink: 91 }).place);
  for (const bad of [null, {}, { ...perfect, sink: -1 }, { ...perfect, sink: NaN }, { ...perfect, aim: '3' }, { ...perfect, off: 1e9 }]) assert.equal(scoreTask('landing', bad), null);
  assert.equal(scoreTask('nothing', perfect), null);
  assert.equal(scoreTask('turbulence', { high: 9000, turn: 170, bank: 90, pace: 200 }).score, 0);
});

test('the same gusts for everyone on one day', () => {
  const a = fly(START + 3, pilot), b = fly(START + 3, pilot);
  assert.deepEqual(a.result.r, b.result.r);
});
