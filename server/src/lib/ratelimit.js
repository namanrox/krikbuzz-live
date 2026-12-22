// Sliding-window rate limiter. Uses an atomic Redis Lua script when Redis is available
// (correct across instances), otherwise an in-memory window (single instance).
// Only accepted hits are recorded, so a blocked user regains a slot as soon as the oldest
// accepted hit leaves the window.

const LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local win = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - win)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, win)
  return {1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return {0, tonumber(oldest[2]) + win - now}
`;

export function createRateLimiter({ redis = null, limit, windowMs, prefix }) {
  const memory = new Map();
  let counter = 0;

  if (!redis) {
    const sweep = setInterval(() => {
      const cutoff = Date.now() - windowMs;
      for (const [key, hits] of memory) if (hits[hits.length - 1] <= cutoff) memory.delete(key);
    }, 60_000);
    sweep.unref();
  }

  async function hit(key, now = Date.now()) {
    if (redis) {
      const [ok, retry] = await redis.eval(
        LUA, 1, `rl:${prefix}:${key}`, now, windowMs, limit, `${now}:${process.pid}:${counter++}`,
      );
      return { allowed: Number(ok) === 1, retryAfterMs: Math.max(0, Number(retry)) };
    }
    const hits = (memory.get(key) || []).filter((t) => t > now - windowMs);
    if (hits.length < limit) {
      hits.push(now);
      memory.set(key, hits);
      return { allowed: true, retryAfterMs: 0 };
    }
    memory.set(key, hits);
    return { allowed: false, retryAfterMs: hits[0] + windowMs - now };
  }

  return { hit, limit, windowMs };
}

/** Express middleware for coarse per-IP limits (auth, ask). */
export function ipRateLimit(limiter) {
  return async (req, res, next) => {
    const { allowed, retryAfterMs } = await limiter.hit(req.ip || 'unknown');
    if (allowed) return next();
    res.set('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
    return res.status(429).json({ error: 'rate_limited', message: 'Too many requests, slow down', retryAfterMs });
  };
}
