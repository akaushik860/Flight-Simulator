import test from 'node:test';
import assert from 'node:assert/strict';
import { countries, countryName, flag, nth, untilNext, untilWeek, report, wouldRank, newId } from '../src/board.js';
import { possible } from '../server/worker.js';
import { cardText } from '../src/card.js';
import { arriving } from '../src/store.js';

test('countries, flags and words', () => {
  const all = countries();
  assert.ok(all.length > 220 && all.every(([c, n]) => /^[A-Z]{2}$/.test(c) && n && n !== c), all.filter(([c, n]) => n === c).join());
  assert.equal(new Set(all.map(([c]) => c)).size, all.length);
  assert.equal(countryName('IN'), 'India'); assert.equal(flag('IN'), '🇮🇳'); assert.equal(flag('<b'), '');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 50, 101, 111].map(nth), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '50th', '101st', '111th']);
  assert.equal(untilNext(864e5 * 5 - 380 * 6e4), '6 h 20 min'); assert.equal(untilNext(864e5 * 5 - 1000), '1 min');
  // Day 20811 is Thursday 24 December 2026; the week ends as Monday begins.
  assert.equal(untilWeek(20811 * 864e5), '4 days'); assert.equal(untilWeek(20814 * 864e5), '24 hours'); assert.equal(untilWeek(20815 * 864e5 - 1000), 'less than an hour'); assert.equal(untilWeek(20815 * 864e5), '7 days');
});

test('what is sent passes the server’s check, even for the softest touch', () => {
  assert.ok(possible(report({ sink: 0.001, fromAim: 100, x: -3, speed: 66, stoppedOnRunway: true })));
  assert.match(newId(), /^[0-9a-f]{32}$/);
});

test('the rank a landing would take', () => {
  const top = [{ score: 98, sink: 72 }, { score: 97, sink: 88 }, { score: 97, sink: 120 }];
  assert.equal(wouldRank([], 10, 5), 1); assert.equal(wouldRank(top, 97, 0.5), 3); assert.equal(wouldRank(top, 100, 1), 1);
  assert.equal(wouldRank(Array(50).fill(top[0]), 50, 1), null);
});

test('share picture names a top 3 place, and the entry moves to the new address', () => {
  assert.equal(cardText({ daily: true, rank: 2 }).badge, '2nd in the world today'); assert.equal(cardText({ daily: true, rank: 4 }).badge, 'Daily challenge'); assert.equal(cardText({ daily: true }).badge, 'Daily challenge'); assert.equal(cardText({}).badge, '');
  const link = (board) => `#from=${encodeURIComponent(JSON.stringify({ daily: null, landings: 0, board }))}`, me = { id: 'a'.repeat(32), name: 'Riya', country: 'IN' };
  assert.deepEqual(arriving(link(me)), { board: me }); assert.deepEqual(arriving(link({ ...me, id: 'x' })), {}); assert.deepEqual(arriving(link({ no: true })), {});
});
