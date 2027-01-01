import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulateThunderSlot } from './thunder-slot.ts';

test('same server seed always produces the same settled result', () => {
  const first = simulateThunderSlot(2, 3, 987654321);
  const second = simulateThunderSlot(2, 3, 987654321);
  assert.deepEqual(first, second);
});

test('stake selection and payout stay within the configured 5,000x cap', () => {
  for (let sizeIndex = 0; sizeIndex < 7; sizeIndex++) {
    for (let multiplier = 1; multiplier <= 10; multiplier++) {
      const result = simulateThunderSlot(sizeIndex, multiplier, 123456789);
      assert.equal(result.stake, [2, 4, 10, 20, 40, 60, 100][sizeIndex] * multiplier);
      assert.ok(result.payout >= 0);
      assert.ok(result.payout <= result.stake * 5000);
    }
  }
});

test('invalid bets and seeds are rejected', () => {
  assert.throws(() => simulateThunderSlot(7, 1, 1), RangeError);
  assert.throws(() => simulateThunderSlot(0, 11, 1), RangeError);
  assert.throws(() => simulateThunderSlot(0, 1, 0), RangeError);
});
