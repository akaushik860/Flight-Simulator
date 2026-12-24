import test from 'node:test';
import assert from 'node:assert/strict';
import { track } from '../src/stats.js';

test('only feedback reaches the tracker, and a missing or broken one is ignored', async () => {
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
