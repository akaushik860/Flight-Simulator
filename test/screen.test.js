import test from 'node:test';
import assert from 'node:assert/strict';
import { fullWay } from '../src/screen.js';

test('each device gets a way to full screen that works there', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1', android = 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36';
  assert.equal(fullWay({ standalone: false, enabled: false, agent: iphone }), 'home');
  assert.equal(fullWay({ standalone: true, enabled: false, agent: iphone }), 'done');
  assert.equal(fullWay({ standalone: false, enabled: false, agent: `${iphone} Instagram 350.0` }), 'app');
  assert.equal(fullWay({ standalone: false, enabled: true, agent: android }), 'api');
  assert.equal(fullWay({ standalone: false, enabled: false, agent: android }), 'none');
});
