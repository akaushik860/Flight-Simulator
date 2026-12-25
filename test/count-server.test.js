import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle } from '../server/worker.js';

function fake() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql) => {
    const s = db.prepare(sql), run = (args) => ({ all: async () => ({ results: s.all(...args) }), first: async () => s.get(...args) ?? null, run: async () => s.run(...args) });
    return { bind: (...args) => run(args), ...run([]) };
  };
  return { DB: { prepare }, STATS_KEY: 'open sesame', raw: db };
}
const DAY = 20811 * 864e5, SITE = 'https://tinygamepad.com';
let ip = 0;
const post = async (env, path, body, now, { origin = SITE, from = `10.1.${ip >> 8}.${ip++ & 255}` } = {}) => {
  const r = await handle(new Request(`https://board.test${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { Origin: origin, 'CF-Connecting-IP': from } }), env, now);
  return { status: r.status, ...(await r.json()) };
};
const stats = (env, now, key = 'open sesame') => post(env, '/stats', { key }, now);

test('adds up play by hour and by Indian day, and keeps nothing about players', async () => {
  const env = fake(), midnight = DAY - 5.5 * 36e5; // Midnight in India.
  await post(env, '/count', { beat: 1, opens: 1, flights: 2 }, midnight - 1);
  await post(env, '/count', { beat: 1, opens: 1, flights: 3, landings: 1 }, midnight + 1);
  await post(env, '/count', { crashes: 1 }, midnight + 2);
  await post(env, '/count', { flights: 5, daily: 1 }, midnight + 36e5);
  const s = await stats(env, midnight + 36e5 + 1);
  assert.equal(s.today, 20811);
  assert.deepEqual(s.days.map((d) => [d.t, d.opens, d.flights, d.landings, d.crashes, d.daily]), [[20810, 1, 2, 0, 0, 0], [20811, 1, 8, 1, 1, 1]]);
  assert.deepEqual(s.hours.map((h) => [h.t, h.flights]), [[s.hour - 2, 2], [s.hour - 1, 3], [s.hour, 5]]);
  assert.equal(s.hour % 24, 1);
  assert.deepEqual(env.raw.prepare('SELECT COUNT(*) AS n FROM activity').get().n, 3, 'one row for five minutes');
  assert.deepEqual(env.raw.prepare('PRAGMA table_info(activity)').all().map((c) => c.type), Array(11).fill('INTEGER'));
});

test('tells how many are playing', async () => {
  const env = fake(), from = DAY + 10 * 36e5;
  for (let p = 0; p < 30; p++) for (let t = p * 4e3; t < 9 * 6e4; t += 120e3) await post(env, '/count', { beat: 1 }, from + t);
  const { online } = await stats(env, from + 9 * 6e4);
  assert.ok(Math.abs(online - 30) <= 2, `${online}`);
  assert.equal((await stats(env, from + 36e5)).online, 0);
});

test('needs the password, and slows down guessing', async () => {
  const env = fake();
  assert.equal((await stats(env, DAY, 'wrong')).status, 401);
  assert.equal((await stats(env, DAY, undefined)).status, 200);
  assert.equal((await post(env, '/stats', {}, DAY)).status, 401);
  assert.equal((await post({ DB: env.DB }, '/stats', { key: 'undefined' }, DAY)).status, 503);
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await post(env, '/stats', { key: `${i}` }, DAY, { from: '8.8.4.4' })).status);
  assert.deepEqual([codes[9], codes[11]], [401, 429]);
});

test('ignores nonsense and strangers, and never uses up the leaderboard’s limit', async () => {
  const env = fake(), t = DAY + 2 * 864e5;
  assert.equal((await post(env, '/count', { flights: 1 }, t, { origin: 'https://evil.example' })).status, 403);
  for (const b of ['{', 'null', '5', '"x"']) assert.equal((await post(env, '/count', b, t)).status, 400, b);
  await post(env, '/count', { flights: 1e9, landings: -5, crashes: 'x', daily: 1.5, evil: 1 }, t);
  const [d] = (await stats(env, t)).days;
  assert.deepEqual([d.flights, d.landings, d.crashes, d.daily], [20, 0, 0, 0]);
  for (let i = 0; i < 100; i++) assert.equal((await post(env, '/count', { beat: 1 }, t, { from: '7.7.7.7' })).status, 200);
  assert.equal((await post(env, '/me', { id: '0'.repeat(32), day: 1 }, t, { from: '7.7.7.7' })).status, 200);
});

test('stops counting for the day before the free limit', async () => {
  const env = fake(), t = DAY + 4 * 864e5 + 36e5;
  assert.equal((await post(env, '/count', { beat: 1 }, t)).again, true);
  env.raw.exec('UPDATE activity SET messages = 60000');
  assert.equal((await post(env, '/count', { beat: 1 }, t + 301e3)).again, false);
  assert.equal(env.raw.prepare('SELECT SUM(messages) AS n FROM activity').get().n, 60000);
  assert.equal((await post(env, '/count', { beat: 1 }, t + 864e5)).again, true);
});
