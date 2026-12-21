const WINDOW_MS = 60_000;
/** Hard cap on tracked subjects so the map cannot grow without bound when more than 10k distinct subjects are active within a minute. */
const MAX_TRACKED_SUBJECTS = 10_000;
export class RateLimiter {
    rpm;
    windows = new Map();
    constructor(options) {
        this.rpm = Math.max(0, options.requestsPerMinute);
    }
    get enabled() {
        return this.rpm > 0;
    }
    /** Number of distinct subjects currently tracked (for tests/monitoring). */
    get trackedSubjects() {
        return this.windows.size;
    }
    /**
     * Drop expired windows; if the map is still at capacity (all subjects active
     * within the current window), evict the oldest-tracked subjects first —
     * memory stays bounded at MAX_TRACKED_SUBJECTS even under a distinct-subject
     * flood (an evicted subject simply gets a fresh window on its next call).
     */
    sweep(now) {
        for (const [key, state] of this.windows) {
            if (now - state.windowStart >= WINDOW_MS)
                this.windows.delete(key);
        }
        while (this.windows.size >= MAX_TRACKED_SUBJECTS) {
            const oldest = this.windows.keys().next().value;
            if (oldest === undefined)
                break;
            this.windows.delete(oldest);
        }
    }
    /**
     * Consume one slot for the subject.
     * @returns allowed, plus seconds to wait (0 when allowed) for the Retry-After header.
     */
    consume(subject) {
        if (!this.enabled)
            return { allowed: true, retryAfterSeconds: 0 };
        const now = Date.now();
        const current = this.windows.get(subject);
        if (!current || now - current.windowStart >= WINDOW_MS) {
            if (this.windows.size >= MAX_TRACKED_SUBJECTS) {
                this.sweep(now);
            }
            this.windows.set(subject, { windowStart: now, count: 1 });
            return { allowed: true, retryAfterSeconds: 0 };
        }
        if (current.count < this.rpm) {
            current.count += 1;
            return { allowed: true, retryAfterSeconds: 0 };
        }
        const retryAfterSeconds = Math.max(1, Math.ceil((current.windowStart + WINDOW_MS - now) / 1000));
        return { allowed: false, retryAfterSeconds };
    }
}
//# sourceMappingURL=rate-limiter.js.map