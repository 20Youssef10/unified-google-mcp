export interface ResponseCacheOptions {
    ttlMs: number;
    maxEntries: number;
}
export declare class ResponseCache {
    private readonly ttlMs;
    private readonly maxEntries;
    private readonly store;
    constructor(options: ResponseCacheOptions);
    get enabled(): boolean;
    private key;
    get(toolName: string, accountId: string, rawArgs: Record<string, unknown>): unknown | undefined;
    set(toolName: string, accountId: string, rawArgs: Record<string, unknown>, value: unknown): void;
    /** Invalidate entries for a tool after any successful mutating call. */
    invalidateTool(toolName: string): void;
    clear(): void;
}
