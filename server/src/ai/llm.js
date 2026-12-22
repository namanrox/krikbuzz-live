// Minimal OpenAI-compatible chat client (Groq / OpenRouter / Gemini) with:
//  - a hard timeout and a circuit breaker, so a slow or failing provider can never stall the match
//  - quota awareness: interactive calls (moderation, Ask) are always preferred; background calls
//    (per-ball commentary, summaries) only run while there is spare quota, so a free-tier key
//    is never exhausted by commentary
import { config } from '../config.js';

const breaker = { failures: 0, openUntil: 0 };
const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 30_000;

const quota = {
  rateLimitedUntil: 0, // set from Retry-After on HTTP 429
  remainingRequests: null, // provider's remaining request budget (Groq: per day), from headers
  backgroundCalls: [], // timestamps of background calls in the last minute
};

export function llmEnabled() {
  return Boolean(config.llm.apiKey && config.llm.baseUrl && config.llm.model && config.llm.provider !== 'none');
}

/**
 * @param {'interactive'|'background'} priority
 */
export function llmAvailable(priority = 'interactive') {
  const now = Date.now();
  if (!llmEnabled() || now < breaker.openUntil || now < quota.rateLimitedUntil) return false;
  if (priority === 'background') {
    if (quota.remainingRequests != null && quota.remainingRequests <= config.llm.reserveRequests) return false;
    quota.backgroundCalls = quota.backgroundCalls.filter((t) => t > now - 60_000);
    if (quota.backgroundCalls.length >= config.llm.backgroundRpm) return false;
  }
  return true;
}

export function llmQuota() {
  return {
    remainingRequests: quota.remainingRequests,
    rateLimitedForMs: Math.max(0, quota.rateLimitedUntil - Date.now()),
    circuitOpenForMs: Math.max(0, breaker.openUntil - Date.now()),
  };
}

function readQuotaHeaders(res) {
  const remaining = res.headers.get('x-ratelimit-remaining-requests');
  if (remaining != null && !Number.isNaN(Number(remaining))) quota.remainingRequests = Number(remaining);
}

export async function llmChat(messages, { maxTokens = 120, temperature = 0.2, json = false, timeoutMs, priority = 'interactive' } = {}) {
  if (!llmAvailable(priority)) throw new Error('LLM unavailable');
  if (priority === 'background') quota.backgroundCalls.push(Date.now());
  try {
    const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.apiKey}` },
      body: JSON.stringify({
        model: config.llm.model,
        messages,
        max_tokens: maxTokens,
        temperature,
        ...config.llm.extraBody,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs ?? config.llm.timeoutMs),
    });
    readQuotaHeaders(res);
    if (res.status === 429) {
      // Quota, not an outage: back off for exactly as long as the provider asks.
      const retryAfter = Number(res.headers.get('retry-after')) || 10;
      quota.rateLimitedUntil = Date.now() + retryAfter * 1000;
      console.warn(`[llm] rate limited by provider for ${retryAfter}s (remaining today: ${quota.remainingRequests ?? 'unknown'})`);
      const err = new Error('LLM rate limited');
      err.rateLimited = true;
      throw err;
    }
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error('LLM returned no content');
    breaker.failures = 0;
    // Reasoning models may still inline their thinking; never let it reach users.
    return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  } catch (err) {
    if (!err.rateLimited) {
      breaker.failures += 1;
      if (breaker.failures >= FAILURE_THRESHOLD) {
        breaker.openUntil = Date.now() + COOLDOWN_MS;
        breaker.failures = 0;
        console.warn(`[llm] circuit open for ${COOLDOWN_MS / 1000}s after repeated failures: ${err.message}`);
      }
    }
    throw err;
  }
}

/** Parse a JSON object out of a model reply (tolerates ```json fences and chatter). */
export function parseJsonReply(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object in reply');
  return JSON.parse(text.slice(start, end + 1));
}
