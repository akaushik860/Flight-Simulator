import test from 'node:test';
import assert from 'node:assert/strict';
import { feedbackData } from '../src/feedback.js';

test('feedback fits what Umami keeps, and an empty idea is left out', () => {
  assert.deepEqual(feedbackData(4, '  add\n helicopters ', { device: 'phone' }), { stars: 4, device: 'phone', idea: '4★ add helicopters' });
  assert.deepEqual(feedbackData(5, '   '), { stars: 5 });
  assert.equal(feedbackData(1, 'x'.repeat(900)).idea.length, 500);
});
