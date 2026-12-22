import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../../src/lib/ratelimit.js';

test('5 messages per 10 seconds, sliding window', async () => {
  const rl = createRateLimiter({ limit: 5, windowMs: 10_000, prefix: 't' });
  const t0 = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal((await rl.hit('u1', t0 + i * 100)).allowed, true);
  const blocked = await rl.hit('u1', t0 + 600);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 9400);
  assert.equal((await rl.hit('u2', t0 + 600)).allowed, true, 'limits are per user');
  assert.equal((await rl.hit('u1', t0 + 10_001)).allowed, true, 'slot frees when the oldest hit leaves the window');
  assert.equal((await rl.hit('u1', t0 + 10_002)).allowed, false);
});
