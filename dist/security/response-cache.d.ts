export interface ResponseCacheOptions {
    ttlMs: number;
    maxEntries: number;
}
/**
 * Google Workspace services whose cached data is subject to the Workspace AI
 * Tools Addendum 30-day retention limit for external agents.
 */
export declare const WORKSPACE_DATA_SERVICES: ReadonlySet<string>;
/** Hard upper bound (Workspace external-agent 30-day data rule) on any entry's life. */
export declare const WORKSPACE_DATA_MAX_AGE_MS: number;
export declare class ResponseCache {
    private readonly ttlMs;
    private readonly maxEntries;
    private readonly store;
    constructor(options: ResponseCacheOptions);
    get enabled(): boolean;
    /** The effective per-entry TTL (after the 30-day Workspace clamp). */
    get effectiveTtlMs(): number;
    /** Number of currently cached entries. */
    get size(): number;
    private key;
    get(toolName: string, accountId: string, rawArgs: Record<string, unknown>): unknown | undefined;
    set(toolName: string, accountId: string, rawArgs: Record<string, unknown>, value: unknown, service?: string): void;
    /** Invalidate entries for a tool after any successful mutating call. */
    invalidateTool(toolName: string): void;
    /**
     * Scoped invalidation: after a successful mutating call on `service`, drop
     * only the cached reads of that service for that account. Reads cached for
     * other accounts or other services stay valid.
     */
    invalidateService(accountId: string, service: string): void;
    /** Drop every cached response bound to an account (revocation / disconnect purge). */
    purgeAccount(accountId: string): number;
    /**
     * Workspace 2027 rule: external agents must be able to purge cached Google
     * Workspace data per account. Drops entries whose service is a Workspace
     * service for that account.
     */
    purgeWorkspace(accountId: string): number;
    clear(): void;
}
