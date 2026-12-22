import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const here = path.dirname(fileURLToPath(import.meta.url));

const int = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

// OpenAI-compatible chat-completions endpoints. All three speak the same wire format,
// so one tiny fetch client covers them; switch provider with LLM_PROVIDER.
const LLM_DEFAULTS = {
  // qwen3 is a reasoning model: Groq's reasoning_format=hidden returns only the final answer.
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b', extraBody: { reasoning_format: 'hidden' } },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.1-8b-instruct' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
};

const DEV_JWT_SECRET = 'dev-only-insecure-jwt-secret';
const DEV_ADMIN_PASSWORD = 'Admin@12345';

const provider = (env.LLM_PROVIDER || 'none').toLowerCase();
const llmDefaults = LLM_DEFAULTS[provider] || {};

export const config = {
  env: env.NODE_ENV || 'development',
  port: int(env.PORT, 4000),
  instanceId: env.INSTANCE_ID || `${os.hostname()}-${process.pid}`,
  databaseUrl: env.DATABASE_URL || 'postgres://localhost:5432/krikbuzz',
  dbPoolSize: int(env.DB_POOL_SIZE, 20),
  databaseSsl: env.DATABASE_SSL === 'true',
  redisUrl: env.REDIS_URL || '',
  jwtSecret: env.JWT_SECRET || DEV_JWT_SECRET,
  jwtTtl: env.JWT_TTL || '7d',
  adminEmail: (env.ADMIN_EMAIL || 'admin@krikbuzz.dev').toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || DEV_ADMIN_PASSWORD,
  // Optional demo fan account for reviewers (seeded only when a password is available).
  demoFanEmail: (env.DEMO_FAN_EMAIL || 'fan@krikbuzz.dev').toLowerCase(),
  demoFanPassword: env.DEMO_FAN_PASSWORD || ((env.NODE_ENV || 'development') === 'production' ? '' : 'Fan@12345'),
  corsOrigin: env.CORS_ORIGIN || '',
  trustProxy: int(env.TRUST_PROXY, 1),
  webDir: env.WEB_DIR || path.resolve(here, '../../web/out'),

  // Simulator
  runSimulator: env.RUN_SIMULATOR !== 'false',
  ballIntervalMs: int(env.BALL_INTERVAL_MS, 2500), // contract: at least one ball every 3 s
  oversPerInnings: int(env.OVERS_PER_INNINGS, 6),
  // Free-tier storage: drop balls of editions older than the last N (0 = keep everything).
  keepEditions: int(env.KEEP_EDITIONS, 0),
  // Free hosts sleep idle services, which would stop the simulator. When set, the leader pings
  // this public URL every 10 min. KEEPALIVE=true uses Render's RENDER_EXTERNAL_URL.
  keepAliveUrl: env.KEEPALIVE_URL || (env.KEEPALIVE === 'true' ? env.RENDER_EXTERNAL_URL || '' : ''),

  // Chat
  chatLimit: int(env.CHAT_RATE_LIMIT, 5),
  chatWindowMs: int(env.CHAT_RATE_WINDOW_MS, 10_000),

  llm: {
    provider,
    apiKey: env.LLM_API_KEY || '',
    baseUrl: (env.LLM_BASE_URL || llmDefaults.baseUrl || '').replace(/\/$/, ''),
    model: env.LLM_MODEL || llmDefaults.model || '',
    timeoutMs: int(env.LLM_TIMEOUT_MS, 4000),
    // Provider-specific request fields, e.g. LLM_EXTRA_BODY={"reasoning_format":"hidden"}
    // Background work (commentary, summaries) never uses the last N requests of the provider's quota,
    // and is capped per minute; interactive moderation/Ask always get priority.
    reserveRequests: int(env.LLM_RESERVE_REQUESTS, 40),
    backgroundRpm: int(env.LLM_BACKGROUND_RPM, 30),
    extraBody: env.LLM_EXTRA_BODY ? JSON.parse(env.LLM_EXTRA_BODY) : llmDefaults.extraBody || {},
  },

  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY || '',
    privateKey: env.VAPID_PRIVATE_KEY || '',
    subject: env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.dev',
  },
};

if (config.env === 'production') {
  if (config.jwtSecret === DEV_JWT_SECRET || config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production');
  }
  if (config.adminPassword === DEV_ADMIN_PASSWORD) {
    throw new Error('ADMIN_PASSWORD must be set in production');
  }
}
