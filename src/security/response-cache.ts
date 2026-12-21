/**
 * Tiny bounded TTL cache for [read] tool responses.
 *
 * - Keyed by a canonical hash of tool name + account + JSON args.
 * - LRU-ish via insertion-order Map eviction.
 * - Only enabled when MCP_READ_CACHE_TTL_MS > 0. Mutating tools are never cached.
 * - Invalidation is scoped: a successful mutating call invalidates only the
 *   cached reads of the SAME service on the SAME account, not every cached
 *   response for every user.
 * - Workspace 2027 external-agent rules: no cached entry ever outlives
 *   WORKSPACE_DATA_MAX_AGE_MS (30 days), and accounts can be purged wholesale
 *   (`purgeAccount` / `purgeWorkspace`) on revocation or disconnect.
 */
import { createHash } from 'node:crypto';

/**
 * Meta-parameters that never participate in the cache key: the account is
 * keyed separately (accountId) and confirmation/streaming flags are transport
 * concerns, not tool semantics.
 */
const META_ARG_KEYS: ReadonlySet<string> = new Set(['_account', '_confirm', '_stream']);

/**
 * Recursively key-sorts a JSON value so that argument objects with identical
 * content hash identically at every nesting depth. (A plain
 * `JSON.stringify(value, keyArray)` replacer only affects the top level and
 * silently strips nested keys that are absent at the top level — distinct
 * nested args would collide on one cache key.)
 */
function canonicalise(value: unknown, depth: number): unknown {
  if (depth <= 0) return '[truncated]';
  if (Array.isArray(value)) return value.map((item) => canonicalise(item, depth - 1));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalise((value as Record<string, unknown>)[key], depth - 1);
    }
    return out;
  }
  return value;
}

function stableArgsString(rawArgs: Record<string, unknown>): string {
  const bare: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawArgs)) {
    if (META_ARG_KEYS.has(key)) continue;
    bare[key] = value;
  }
  return JSON.stringify(canonicalise(bare, 32));
}

export interface ResponseCacheOptions {
  ttlMs: number;
  maxEntries: number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
  createdAt: number;
  accountId: string;
  service: string;
}

/**
 * Google Workspace services whose cached data is subject to the Workspace AI
 * Tools Addendum 30-day retention limit for external agents.
 */
export const WORKSPACE_DATA_SERVICES: ReadonlySet<string> = new Set([
  'gmail',
  'drive',
  'docs',
  'sheets',
  'slides',
  'calendar',
  'chat',
  'people',
  'forms',
  'keep',
  'meet',
  'script',
  'apps_script',
  'groups',
  'tasks',
  'admin_directory',
  'admin_reports',
  'classroom',
  'google_vault',
]);

/** Hard upper bound (Workspace external-agent 30-day data rule) on any entry's life. */
export const WORKSPACE_DATA_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export class ResponseCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry>();

  constructor(options: ResponseCacheOptions) {
    this.ttlMs = Math.max(0, options.ttlMs);
    this.maxEntries = Math.max(1, options.maxEntries);
  }

  get enabled(): boolean {
    return this.ttlMs > 0;
  }

  /** The effective per-entry TTL (after the 30-day Workspace clamp). */
  get effectiveTtlMs(): number {
    return Math.min(this.ttlMs, WORKSPACE_DATA_MAX_AGE_MS);
  }

  /** Number of currently cached entries. */
  get size(): number {
    return this.store.size;
  }

  private key(toolName: string, accountId: string, rawArgs: Record<string, unknown>): string {
    const stable = stableArgsString(rawArgs);
    const digest = createHash('sha256').update(`${accountId}\u0000${stable}`).digest('hex').slice(0, 32);
    return `${toolName}\u0000${digest}`;
  }

  get(toolName: string, accountId: string, rawArgs: Record<string, unknown>): unknown | undefined {
    if (!this.enabled) return undefined;
    const key = this.key(toolName, accountId, rawArgs);
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(toolName: string, accountId: string, rawArgs: Record<string, unknown>, value: unknown, service?: string): void {
    if (!this.enabled || value === undefined) return;
    const key = this.key(toolName, accountId, rawArgs);
    if (this.store.has(key)) this.store.delete(key);
    const ttl = Math.min(this.ttlMs, WORKSPACE_DATA_MAX_AGE_MS);
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl,
      createdAt: Date.now(),
      accountId,
      service: service ?? '',
    });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  /** Invalidate entries for a tool after any successful mutating call. */
  invalidateTool(toolName: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(`${toolName}\u0000`)) this.store.delete(key);
    }
  }

  /**
   * Scoped invalidation: after a successful mutating call on `service`, drop
   * only the cached reads of that service for that account. Reads cached for
   * other accounts or other services stay valid.
   */
  invalidateService(accountId: string, service: string): void {
    for (const [key, entry] of this.store) {
      if (entry.accountId === accountId && entry.service === service) this.store.delete(key);
    }
  }

  /** Drop every cached response bound to an account (revocation / disconnect purge). */
  purgeAccount(accountId: string): number {
    let purged = 0;
    for (const [key, entry] of this.store) {
      if (entry.accountId === accountId) {
        this.store.delete(key);
        purged += 1;
      }
    }
    return purged;
  }

  /**
   * Workspace 2027 rule: external agents must be able to purge cached Google
   * Workspace data per account. Drops entries whose service is a Workspace
   * service for that account.
   */
  purgeWorkspace(accountId: string): number {
    let purged = 0;
    for (const [key, entry] of this.store) {
      if (entry.accountId === accountId && WORKSPACE_DATA_SERVICES.has(entry.service)) {
        this.store.delete(key);
        purged += 1;
      }
    }
    return purged;
  }

  clear(): void {
    this.store.clear();
  }
}
