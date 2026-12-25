import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle, scoreOf, cleanName, possible, mondayOf } from '../server/worker.js';
import { scoreLanding } from '../src/physics.js';
import { challenge, START, CHALLENGES } from '../src/daily.js';
import { PARTS, scoreTask } from '../src/scoring.js';

// Cloudflare's database, played by the SQLite inside Node.
function fake() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql) => {
    const s = db.prepare(sql), run = (args) => ({ all: async () => ({ results: s.all(...args) }), first: async () => s.get(...args) ?? null, run: async () => s.run(...args) });
    return { bind: (...args) => run(args), ...run([]) };
  };
  return { DB: { prepare }, raw: db };
}
const NOON = 20811 * 864e5 + 12 * 36e5, DAY = 20811, SITE = 'https://clearfield-flight.netlify.app';
const id = (n) => n.toString(16).padStart(32, '0');
const land = (o = {}) => ({ sink: 1, fromAim: 150, x: 1, speed: 68, stopped: true, ...o });
let ip = 0;
const post = async (env, path, body, { now = NOON, origin = SITE, from = `10.0.0.${ip++}` } = {}) => {
  const r = await handle(new Request(`https://board.test${path}`, { method: 'POST', body: JSON.stringify(body), headers: { Origin: origin, 'CF-Connecting-IP': from } }), env, now);
  return { status: r.status, allow: r.headers.get('Access-Control-Allow-Origin'), ...(await r.json()) };
};
const get = async (env, q = '', now = NOON) => (await handle(new Request(`https://board.test/board${q}`, { headers: { Origin: SITE } }), env, now)).json();
const send = (env, n, o, landing, more) => post(env, '/score', { id: id(n), day: DAY, name: `Player ${n}`, country: 'IN', landing: land(landing), ...o }, more);

test('the server scores a landing exactly as the game does', () => {
  for (let i = 0; i < 3000; i++) {
    const l = { sink: Math.random() * 7.4 + 0.05, fromAim: Math.random() * 2500, x: Math.random() * 60 - 30, stopped: Math.random() > 0.2 };
    assert.equal(scoreOf(l), scoreLanding({ ...l, runway: true, stoppedOnRunway: l.stopped }).score);
  }
});

test('ranks by score, then softness, then nearness, then who was first; shows 50', async () => {
  const env = fake();
  await send(env, 1, {}, { sink: 1.5 });
  await send(env, 2, {}, { sink: 0.5 });
  await send(env, 3, {}, { sink: 0.4 });
  await send(env, 4, {}, { sink: 0.4, fromAim: 20 });
  await send(env, 5, {}, { sink: 0.4, fromAim: 20 }, { now: NOON + 5 });
  assert.deepEqual((await get(env)).top.map((t) => t.name), ['Player 4', 'Player 5', 'Player 3', 'Player 2', 'Player 1']);
  for (let n = 10; n < 80; n++) await send(env, n, {}, { sink: 3 + n / 100 });
  const { top } = await get(env);
  assert.equal(top.length, 50);
  assert.deepEqual(Object.keys(top[0]).sort(), ['country', 'name', 'score', 'sink'], 'no player ID leaves the server');
  assert.equal((await post(env, '/me', { id: id(79), day: DAY })).me.rank, 75);
  assert.equal((await post(env, '/me', { id: id(999), day: DAY })).me, null);
});

test('keeps the best landing and the latest name', async () => {
  const env = fake();
  const a = await send(env, 1, {}, { sink: 1 });
  assert.equal(a.me.rank, 1);
  const b = await send(env, 1, { name: 'New Name', country: 'JP' }, { sink: 4 });
  assert.equal(b.me.score, a.me.score); assert.equal(b.me.name, 'New Name'); assert.equal(b.me.country, 'JP'); assert.equal(b.top.length, 1);
  assert.ok((await send(env, 1, {}, { sink: 0.3 })).me.sink < 60);
});

test('refuses impossible landings, wrong days, strangers and broken requests', async () => {
  const env = fake();
  for (const l of [{ sink: 0 }, { sink: 9 }, { sink: '1' }, { sink: NaN }, { fromAim: -1 }, { x: 99 }, { speed: 10 }, { stopped: 1 }]) assert.equal((await send(env, 1, {}, l)).status, 422, JSON.stringify(l));
  assert.equal(possible(null), false);
  assert.equal((await send(env, 1, { day: DAY + 1 })).status, 409);
  assert.equal((await send(env, 1, { day: DAY - 1 })).status, 409);
  assert.equal((await send(env, 1, { day: DAY - 1 }, {}, { now: DAY * 864e5 + 10 * 60e3 })).status, 200);
  assert.equal((await send(env, 1, { country: 'India' })).status, 422);
  assert.equal((await send(env, 1, { id: 'x' })).status, 400);
  const stranger = await send(env, 1, {}, {}, { origin: 'https://evil.example' });
  assert.equal(stranger.status, 403); assert.equal(stranger.allow, null);
  const r = await handle(new Request('https://board.test/score', { method: 'POST', body: '{', headers: { Origin: SITE } }), env, NOON);
  assert.equal(r.status, 400);
});

test('names', () => {
  for (const ok of ['Riya', 'SkyQueen 7', "O'Brien", 'अभिषेक', '佐藤健', 'Zoë', 'Dickson', 'Cassandra', 'Anushka', 'Randhir', 'Lundgren', 'Ace_Pilot', 'Kshitij', 'Harshit', 'Akshita', 'Aporna', 'Nazia', 'Osama', 'Nigam', 'Badminton', 'Poorna']) assert.equal(cleanName(ok), ok, ok);
  for (const no of ['', 'a', 'x'.repeat(17), 'fuck you', 'F u c k', 'sh1t', 'fuuuck', 's h i t', 'CHUTIYA', 'www.x.com', '<b>hi</b>', '9876543210', '98765 43210', '---', 'Admin', null, 5, 'a\u0301\u0301\u0301\u0301\u0301b']) assert.equal(cleanName(no), null, String(no));
  assert.equal(cleanName('  Big   Jet '), 'Big Jet');
});

test('deleting removes every day of that player only; hidden rows vanish; yesterday is kept', async () => {
  const env = fake();
  await send(env, 1); await send(env, 2);
  await send(env, 1, { day: DAY + 1 }, {}, { now: NOON + 864e5 });
  assert.equal((await get(env, '?day=yesterday', NOON + 864e5)).top.length, 2);
  await post(env, '/delete', { id: id(1) }, { now: NOON + 864e5 });
  assert.deepEqual((await get(env, '?day=yesterday', NOON + 864e5)).top.map((t) => t.name), ['Player 2']);
  env.raw.exec('UPDATE scores SET hidden = 1');
  assert.equal((await get(env, '?day=yesterday', NOON + 864e5 + 60e3)).top.length, 0);
});

test('the week adds up each day’s best, Monday to Sunday', async () => {
  const env = fake(), on = (d, n, o, l) => send(env, n, { day: d, ...o }, l, { now: d * 864e5 + 6e7 + n });
  assert.equal(new Date(mondayOf(DAY) * 864e5).toISOString().slice(0, 10), '2026-12-21');
  for (let d = DAY; d < DAY + 4; d++) assert.equal(mondayOf(d), DAY - 3);
  assert.equal(mondayOf(DAY + 4), DAY + 4);
  const one = (await on(DAY - 4, 3, {}, { sink: 0.3 })).me.score; // Sunday: the week before.
  const a = (await on(DAY - 3, 1, {}, { sink: 2 })).me.score;
  await on(DAY, 1, {}, { sink: 4 });
  const b = (await on(DAY, 1, { name: 'Renamed' }, { sink: 2.5 })).me.score;
  const c = (await on(DAY, 2, {}, { sink: 0.3 })).me.score;
  const now = DAY * 864e5 + 7e7, r = await get(env, '?day=week', now);
  assert.deepEqual(r.top, [{ name: 'Renamed', country: 'IN', score: a + b, days: 2 }, { name: 'Player 2', country: 'IN', score: c, days: 1 }]);
  assert.deepEqual(r.last, { name: 'Player 3', country: 'IN', score: one, days: 1 });
  const mine = (n, t = now) => post(env, '/me', { id: id(n), day: 'week' }, { now: t });
  assert.equal((await mine(2)).me.rank, 2); assert.equal((await mine(99)).me, null); assert.equal((await mine(3)).me, null);
  // A landing shows at once to the player who made it, although the list is kept for a minute.
  await on(DAY, 3, {}, { sink: 3 });
  const after = await mine(3, now + 5);
  assert.equal(after.me.rank, 3); assert.equal(after.top.length, 3);
  env.raw.exec(`UPDATE scores SET hidden = 1 WHERE name = 'Renamed'`);
  assert.deepEqual((await get(env, '?day=week', now + 7e4)).top.map((t) => t.name), ['Player 2', 'Player 3']);
  await post(env, '/delete', { id: id(2) }, { now: now + 7e4 });
  assert.deepEqual((await get(env, '?day=week', now + 7e4)).top.map((t) => t.name), ['Player 3']);
  // On Monday the board starts again and names the winner of the week before.
  const monday = await get(env, '?day=week', (DAY + 4) * 864e5 + 1);
  assert.deepEqual([monday.top.length, monday.last.name], [0, 'Player 3']);
});

test('equal weeks go to fewer days, then to who was first', async () => {
  const env = fake(), add = env.raw.prepare('INSERT INTO scores VALUES (?,?,?,?,?,?,?,?,0)');
  add.run(DAY - 1, 'a', 'Two days', 'IN', 40, 1, 1, 1); add.run(DAY, 'a', 'Two days', 'IN', 40, 1, 1, 2);
  add.run(DAY, 'b', 'Later', 'IN', 80, 1, 1, 9); add.run(DAY, 'c', 'Earlier', 'IN', 80, 1, 1, 3);
  await post(env, '/delete', { id: id(5) }); // Empties what the server keeps in memory.
  assert.deepEqual((await get(env, '?day=week')).top.map((t) => t.name), ['Earlier', 'Later', 'Two days']);
});

test('slows down a flood from one address', async () => {
  const env = fake(), codes = [];
  for (let n = 0; n < 45; n++) codes.push((await send(env, n, {}, {}, { from: '9.9.9.9' })).status);
  assert.ok(codes[39] === 200 && codes[44] === 429);
});

test('new challenges: each day takes only its own figures, and the server works out the score', async () => {
  const env = fake(), send = (d, n, o) => post(env, '/score', { id: id(n), day: d, name: `Player ${n}`, country: 'IN', ...o }, { now: d * 864e5 + 6e7 });
  for (let d = START; d < START + CHALLENGES; d++) {
    const { kind } = challenge(d), task = Object.fromEntries(PARTS[kind].map((p) => [p.key, 0]));
    // An old copy of the game still sends a plain landing.
    assert.equal((await send(d, 1, { landing: land() })).status, 422, kind);
    assert.equal((await send(d, 1, { task: { ...task, [PARTS[kind][0].key]: -1 } })).status, 422);
    assert.equal((await send(d, 1, { task: {} })).status, 422);
    assert.equal((await send(d, 1, { task, score: 5 })).me.score, 100);
    const worse = { ...task, [PARTS[kind][0].key]: 1 }, r = await send(d, 2, { task: { ...task, [PARTS[kind][0].key]: PARTS[kind][0].most } });
    assert.deepEqual(r.top.map((t) => t.name), ['Player 1', 'Player 2']);
    assert.ok(r.me.score < 100);
    assert.equal((await send(d, 2, { task: worse })).me.score, scoreTask(kind, worse).score);
  }
  // The days before take landings, as they always did.
  assert.equal((await send(START - 1, 1, { task: {}, landing: land() })).status, 200);
  assert.equal((await send(START - 1, 1, { task: { sink: 0, aim: 0, off: 0, away: 0 } })).status, 422);
});
