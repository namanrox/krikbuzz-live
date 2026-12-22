// Event bus between the simulator/API and the WebSocket hubs.
//  - no REDIS_URL: in-process EventEmitter (single instance)
//  - REDIS_URL set: Redis pub/sub, so any number of API instances fan out the same events (G1)
// Payloads are serialised once by the publisher and forwarded to sockets as the same string.
import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const PREFIX = 'kb:';

export async function createBus(redisUrl) {
  const handlers = new Set();
  const dispatch = (channel, raw) => {
    for (const h of handlers) {
      try {
        h(channel, raw);
      } catch (err) {
        console.error('[bus] handler error', err);
      }
    }
  };

  if (!redisUrl) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    emitter.on('msg', dispatch);
    return {
      kind: 'local',
      redis: null,
      publish(channel, payload) {
        const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
        emitter.emit('msg', channel, raw);
      },
      subscribe(fn) {
        handlers.add(fn);
        return () => handlers.delete(fn);
      },
      async close() {},
    };
  }

  const pub = new Redis(redisUrl, { maxRetriesPerRequest: 2, enableAutoPipelining: true });
  const sub = new Redis(redisUrl, { maxRetriesPerRequest: null });
  pub.on('error', (e) => console.error('[redis:pub]', e.message));
  sub.on('error', (e) => console.error('[redis:sub]', e.message));
  await sub.psubscribe(`${PREFIX}*`);
  sub.on('pmessage', (_pattern, channel, raw) => dispatch(channel.slice(PREFIX.length), raw));

  return {
    kind: 'redis',
    redis: pub, // also used for the chat rate limiter
    publish(channel, payload) {
      const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
      pub.publish(PREFIX + channel, raw).catch((e) => console.error('[bus] publish failed', e.message));
    },
    subscribe(fn) {
      handlers.add(fn);
      return () => handlers.delete(fn);
    },
    async close() {
      await Promise.allSettled([pub.quit(), sub.quit()]);
    },
  };
}

export const matchChannel = (matchId) => `match:${matchId}`;
export const CONTROL_CHANNEL = 'control';
