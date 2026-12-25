import test from 'node:test';
import assert from 'node:assert/strict';
import { pack, unpack, plainName, verdict } from '../src/duel.js';
import { TYPES, LIVERIES } from '../src/fleet.js';
import { TIMES, WEATHER } from '../src/conditions.js';
import { LEVELS } from '../src/levels.js';

const sets = { types: TYPES, liveries: LIVERIES, times: TIMES, weathers: WEATHER, levels: LEVELS, runways: (c) => ({ VABB: ['09', '27'], 'IN-0012': ['18', '36'] })[c] ?? [] }, today = 20814;
// The browser takes a value out of the address before the game sees it.
const through = (d) => unpack(new URL(`https://x.test/?beat=${pack(d)}`).searchParams.get('beat'), sets, today);

test('a challenge survives the trip through a link', () => {
  const landing = { from: 'VABB', runway: '27', type: 'a380', livery: 'emirates', time: 'night', weather: 'storm', level: 'hard', side: -1, score: 92, name: 'Abhishek K' };
  assert.deepEqual(through(landing), landing);
  assert.deepEqual(through({ ...landing, from: 'IN-0012', runway: '18', side: 1, name: "D'Souza" }), { ...landing, from: 'IN-0012', runway: '18', side: 1, name: "D'Souza" });
  assert.deepEqual(through({ day: 20814, score: 88, name: 'अभिषेक' }), { day: 20814, score: 88, name: 'अभिषेक' });
  assert.equal(through({ day: 20814, score: 0, name: '' }).name, '');
  assert.match(pack({ day: 20814, score: 88, name: "A' " }), /^[\w.%-]+$/);
});

test('edited or broken links are refused', () => {
  const good = 'VABB.27.a380.emirates.night.storm.hard.r.92.Sam';
  assert.ok(unpack(good, sets, today));
  for (const bad of ['', null, 'x', 'd20815.90', 'd20814', 'd20814.101', 'd20814.9.Sam.x', good.replace('92', '920'), good.replace('27', '28'), good.replace('a380', 'constructor'), good.replace('emirates', 'nobody'), good.replace('storm', 'changing'), good.replace('hard', 'x'), good.replace('.r.', '.q.'), good.replace('VABB', 'ZZZZ')]) assert.equal(unpack(bad, sets, today), null, String(bad));
  assert.equal(unpack(good.replace('Sam', '<img src=x>'), sets, today).name, '');
});

test('names are short and plain', () => {
  assert.equal(plainName('  Mohit   das '), 'Mohit das');
  assert.equal(plainName('visit evil.com'), '');
  assert.equal([...plainName('a'.repeat(50))].length, 16);
  assert.equal(plainName('---'), '');
});

test('the verdict names the friend', () => {
  assert.equal(verdict(93, 92, 'Sam'), 'You beat Sam!');
  assert.match(verdict(92, 92, 'Sam'), /draw/);
  assert.match(verdict(3, 92, 'Sam'), /^Sam is still/);
});
