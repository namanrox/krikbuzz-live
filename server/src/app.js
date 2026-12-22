import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { errorHandler, httpError } from './lib/errors.js';
import { createRateLimiter, ipRateLimit } from './lib/ratelimit.js';
import { authRouter } from './routes/auth.js';
import { matchesRouter } from './routes/matches.js';
import { pushRouter } from './routes/push.js';
import { llmEnabled, llmQuota } from './ai/llm.js';

export function createApp({ bus, push = null, hub = null, leader = null }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    });
    if (config.corsOrigin && req.path.startsWith('/api')) {
      res.set({
        'Access-Control-Allow-Origin': config.corsOrigin,
        'Access-Control-Allow-Headers': 'authorization, content-type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        Vary: 'Origin',
      });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const redis = bus.redis;
  const authLimiter = ipRateLimit(createRateLimiter({ redis, limit: 60, windowMs: 60_000, prefix: 'auth' }));
  const askLimiter = ipRateLimit(createRateLimiter({ redis, limit: 30, windowMs: 60_000, prefix: 'ask' }));
  const chatLimiter = createRateLimiter({ redis, limit: config.chatLimit, windowMs: config.chatWindowMs, prefix: 'chat' });

  // Contract: exactly { "status": "ok" }
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/stats', (_req, res) =>
    res.json({
      instance: config.instanceId,
      leader: leader?.isLeader() ?? false,
      bus: bus.kind,
      llm: llmEnabled() ? { provider: config.llm.provider, model: config.llm.model, ...llmQuota() } : 'none',
      ws: hub?.stats() ?? null,
      uptimeSec: Math.round(process.uptime()),
    }),
  );

  app.use('/api/auth', authRouter({ authLimiter }));
  app.use('/api/matches', matchesRouter({ bus, chatLimiter, askLimiter }));
  app.use('/api/push', pushRouter({ push }));
  app.use('/api', (_req, _res, next) => next(httpError(404, 'not_found', 'Unknown API route')));

  // Serve the statically exported Next.js client (single origin: same host for /api and /ws).
  if (existsSync(config.webDir)) {
    app.use(
      express.static(config.webDir, {
        extensions: ['html'],
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}_next${path.sep}static${path.sep}`)) {
            res.set('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('.html')) {
            res.set('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.status(404).sendFile(path.join(config.webDir, '404.html'), (err) => err && next());
    });
  }

  app.use(errorHandler);
  return app;
}
