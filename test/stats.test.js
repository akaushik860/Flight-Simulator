import test from 'node:test';
import assert from 'node:assert/strict';
import { track } from '../src/stats.js';

test('counts reach the tracker, and a missing or broken one is ignored', async () => {
  const sent = [];
  track('a');
  globalThis.umami = { track: (...x) => { sent.push(x); } };
  track('b', { score: 5 });
  globalThis.umami = { track: () => { throw new Error('blocked'); } };
  track('c');
  globalThis.umami = { track: () => Promise.reject(new Error('offline')) };
  track('d');
  await new Promise((r) => setTimeout(r, 5));
  delete globalThis.umami;
  assert.deepEqual(sent, [['b', { score: 5 }]]);
});
