import test from 'node:test';
import assert from 'node:assert/strict';
import { LIVERIES } from '../src/fleet.js';

test('every airline in the menu has a country, colours and a tail design', () => {
  const colour = /^#[0-9a-f]{6}$/;
  for (const [key, l] of Object.entries(LIVERIES)) {
    for (const part of ['ink', 'body', 'belly', 'tail', 'engine', 'tip']) assert.match(l[part], colour, `${key} ${part}`);
    assert.ok(l.fin || l.bands, `${key} tail`);
    for (const [c, ...at] of l.fin ?? []) { assert.match(c, colour); assert.ok(at.length >= 6 && at.length % 2 === 0 && at.every(Number.isFinite), key); }
    if (l.hidden) continue;
    assert.ok(l.name && l.country, key);
    assert.ok(l.chip || l.bands, `${key} colour sample`);
  }
});
