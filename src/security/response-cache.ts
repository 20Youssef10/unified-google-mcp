/**
 * Tiny bounded TTL cache for [read] tool responses.
 *
 * - Keyed by a canonical hash of tool name + account + JSON args.
 * - LRU-ish via insertion-order Map eviction.
 * - Only enabled when MCP_READ_CACHE_TTL_MS > 0. Mutating tools are never cached.
 */
import { createHash } from 'node:crypto';

export interface ResponseCacheOptions {
  ttlMs: number;
  maxEntries: number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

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

  private key(toolName: string, accountId: string, rawArgs: Record<string, unknown>): string {
    const stable = JSON.stringify(rawArgs, Object.keys(rawArgs).sort());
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

  set(toolName: string, accountId: string, rawArgs: Record<string, unknown>, value: unknown): void {
    if (!this.enabled || value === undefined) return;
    const key = this.key(toolName, accountId, rawArgs);
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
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

  clear(): void {
    this.store.clear();
  }
}
