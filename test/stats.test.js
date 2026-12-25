import test from 'node:test';
import assert from 'node:assert/strict';
import { track, startCounting, BEAT } from '../src/stats.js';

test('only feedback reaches Umami, and a missing or broken one is ignored', async () => {
  const sent = [];
  track('feedback');
  globalThis.umami = { track: (...x) => { sent.push(x); } };
  track('feedback', { stars: 5 });
  track('flight-started');
  globalThis.umami = { track: () => { throw new Error('blocked'); } };
  track('feedback');
  globalThis.umami = { track: () => Promise.reject(new Error('offline')) };
  track('feedback');
  await new Promise((r) => setTimeout(r, 5));
  delete globalThis.umami;
  assert.deepEqual(sent, [['feedback', { stars: 5 }]]);
});

test('play is counted in small messages, only on the real site, until the server has enough', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sent = [], left = [], heard = {}, settle = () => new Promise((r) => setImmediate(r));
  let answer = async () => ({ ok: true, json: async () => ({ again: true }) });
  const page = { location: { protocol: 'http:' }, document: { hidden: false, addEventListener: (k, f) => { heard[k] = f; } }, navigator: { sendBeacon: (u, b) => { left.push([u, JSON.parse(b)]); } }, fetch: (u, o) => { sent.push([u, JSON.parse(o.body)]); return answer(); } };
  startCounting('', page); startCounting('https://s', page);
  assert.equal(sent.length, 0);
  page.location.protocol = 'https:';
  startCounting('https://s', page);
  assert.deepEqual(sent.pop(), ['https://s/count', { beat: 1, opens: 1 }]);
  await settle();
  track('flight-started'); track('daily-challenge'); track('crashed', { reason: 'x' }); track('flight-started'); track('feedback');
  assert.equal(sent.length, 0, 'an event waits for the next message');
  t.mock.timers.tick(BEAT); await settle();
  assert.deepEqual(sent.pop()[1], { flights: 2, daily: 1, crashes: 1, beat: 1 });
  // Going away sends what is waiting, once, and a page out of view is not counted as playing.
  page.document.hidden = true; heard.visibilitychange();
  assert.equal(left.length, 0);
  track('landing'); heard.visibilitychange(); heard.visibilitychange();
  assert.deepEqual(left, [['https://s/count', { landings: 1 }]]);
  t.mock.timers.tick(BEAT); assert.equal(sent.length, 0);
  page.document.hidden = false;
  answer = async () => { throw new Error('offline'); };
  t.mock.timers.tick(BEAT); await settle(); assert.equal(sent.splice(0).length, 1);
  answer = async () => ({ ok: true, json: async () => ({ again: false }) });
  t.mock.timers.tick(BEAT); await settle(); assert.equal(sent.splice(0).length, 1);
  t.mock.timers.tick(5 * BEAT); await settle();
  assert.equal(sent.length, 0);
});
