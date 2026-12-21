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
    /**
     * Consume one slot for the subject.
     * @returns allowed, plus seconds to wait (0 when allowed) for the Retry-After header.
     */
    consume(subject: string): {
        allowed: boolean;
        retryAfterSeconds: number;
    };
}
