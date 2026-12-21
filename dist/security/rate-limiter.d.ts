/**
 * Fixed-window per-subject rate limiter for the HTTP transport.
 * Subjects are authenticated token aliases or remote addresses.
 * A limit of 0 disables limiting entirely.
 */
export interface RateLimiterOptions {
    requestsPerMinute: number;
}
export declare class RateLimiter {
    private readonly rpm;
    private readonly windows;
    constructor(options: RateLimiterOptions);
    get enabled(): boolean;
    /** Number of distinct subjects currently tracked (for tests/monitoring). */
    get trackedSubjects(): number;
    /**
     * Drop expired windows; if the map is still at capacity (all subjects active
     * within the current window), evict the oldest-tracked subjects first —
     * memory stays bounded at MAX_TRACKED_SUBJECTS even under a distinct-subject
     * flood (an evicted subject simply gets a fresh window on its next call).
     */
    private sweep;
    /**
     * Consume one slot for the subject.
     * @returns allowed, plus seconds to wait (0 when allowed) for the Retry-After header.
     */
    consume(subject: string): {
        allowed: boolean;
        retryAfterSeconds: number;
    };
}
