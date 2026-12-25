import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAPHICS, gfx, firstPick, useGraphics } from '../src/graphics.js';

test('the first graphics level suits the device', () => {
  assert.equal(firstPick('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 8, false), 'high');
  assert.equal(firstPick('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)', 12, false), 'high');
  assert.equal(firstPick('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', 8, false), 'medium');
  assert.equal(firstPick('Google SwiftShader', 16, false), 'low');
  assert.equal(firstPick('', 2, false), 'low');
  assert.equal(firstPick('Adreno (TM) 740', 8, true), 'medium');
  assert.equal(firstPick('Apple GPU', 4, true), 'low');
});

test('each level costs at least as much as the one below, and phones get their own values', () => {
  const { low, medium, high } = GRAPHICS;
  for (const [a, b] of [[low, medium], [medium, high]]) {
    assert.ok(a.clouds * a.puffs < b.clouds * b.puffs);
    for (const k of ['dots', 'shade', 'split']) a[k].forEach((v, i) => assert.ok(v <= b[k][i], k));
  }
  assert.equal(useGraphics('high', true).split, 1.8);
  assert.equal(useGraphics('low', false).split, 1.8);
  assert.equal(gfx.level, 'low');
});
