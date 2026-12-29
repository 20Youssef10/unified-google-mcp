import { randomUUID } from 'node:crypto';
import type { RateLimiterLike, RateLimitDecision } from './rate-limiter.js';

/**
 * Distributed sliding-window rate limiting (deferred roadmap item). Uses an
 * atomic Redis Lua script (sorted-set timestamps) so multiple replicas share
 * one budget with the same semantics as the in-memory RateLimiter.
 */
export interface DistributedRateLimitStore {
  consume(subjectKey: string, windowMs: number, limit: number): Promise<RateLimitDecision>;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return {1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retryMs = window
if oldest[2] then
  retryMs = (tonumber(oldest[2]) + window) - now
end
if retryMs < 1 then retryMs = 1 end
return {0, math.ceil(retryMs / 1000)}
`;

export class DistributedRateLimiter implements RateLimiterLike {
  private readonly rpm: number;
  private readonly store: DistributedRateLimitStore;
  private readonly windowMs: number;

  constructor(options: { requestsPerMinute: number; store: DistributedRateLimitStore; windowMs?: number }) {
    this.rpm = Math.max(0, options.requestsPerMinute);
    this.store = options.store;
    this.windowMs = options.windowMs ?? 60_000;
  }

  get enabled(): boolean {
    return this.rpm > 0;
  }

  async consume(subject: string): Promise<RateLimitDecision> {
    if (!this.enabled) return { allowed: true, retryAfterSeconds: 0 };
    return this.store.consume(subject, this.windowMs, this.rpm);
  }
}

export interface UpstashRateLimitStoreOptions {
  restUrl: string;
  token: string;
  keyPrefix?: string;
  fetchFn?: typeof fetch;
}

/** Upstash Redis REST implementation of DistributedRateLimitStore. */
export class UpstashRateLimitStore implements DistributedRateLimitStore {
  private readonly endpoint: string;
  private readonly token: string;
  private readonly keyPrefix: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: UpstashRateLimitStoreOptions) {
    const url = new URL(options.restUrl);
    if (url.protocol !== 'https:') throw new Error('UPSTASH_REDIS_REST_URL must use https://.');
    if (!options.token) throw new Error('UPSTASH_REDIS_REST_TOKEN is required.');
    this.endpoint = url.toString().replace(/\/+$/, '');
    this.token = options.token;
    this.keyPrefix = options.keyPrefix ?? 'unified-google-mcp:ratelimit:';
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async consume(subjectKey: string, windowMs: number, limit: number): Promise<RateLimitDecision> {
    const res = await this.fetchFn(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify([
        'EVAL',
        SLIDING_WINDOW_LUA,
        '1',
        `${this.keyPrefix}${subjectKey}`,
        String(Date.now()),
        String(windowMs),
        String(limit),
        `${Date.now()}-${randomUUID()}`,
      ]),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Upstash rate-limit HTTP ${res.status}.`);
    }
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) throw new Error(`Upstash rate-limit error: ${payload.error}`);
    if (!Array.isArray(payload.result) || payload.result.length < 2) {
      throw new Error('Upstash rate-limit returned an unexpected response.');
    }
    const allowed = Number(payload.result[0]) === 1;
    const retryAfterSeconds = allowed ? 0 : Math.max(1, Number(payload.result[1]) || 1);
    return { allowed, retryAfterSeconds };
  }
}
