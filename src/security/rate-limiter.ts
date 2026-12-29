/**
 * Sliding-window per-subject rate limiter for the HTTP transport (P2-9 / L-06).
 * Subjects are authenticated token aliases or remote addresses.
 * A limit of 0 disables limiting entirely.
 *
 * The window is a true sliding 60-second window (timestamps of accepted
 * requests), so the 2× boundary burst of a fixed window is not possible.
 * When the tracked-subject cap is reached, new subjects are rejected instead
 * of evicting active ones (evicting reset their budget).
 */
export interface RateLimiterOptions {
  requestsPerMinute: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Common interface implemented by the in-memory and distributed rate limiters. */
export interface RateLimiterLike {
  readonly enabled: boolean;
  consume(subject: string): RateLimitDecision | Promise<RateLimitDecision>;
}

const WINDOW_MS = 60_000;
/** Hard cap on tracked subjects so the map cannot grow without bound. */
const MAX_TRACKED_SUBJECTS = 10_000;

export class RateLimiter implements RateLimiterLike {
  private readonly rpm: number;
  private readonly windows = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    this.rpm = Math.max(0, options.requestsPerMinute);
  }

  get enabled(): boolean {
    return this.rpm > 0;
  }

  /** Number of distinct subjects currently tracked (for tests/monitoring). */
  get trackedSubjects(): number {
    return this.windows.size;
  }

  /** Drop subjects whose newest request is older than the window. */
  private sweep(now: number): void {
    for (const [key, stamps] of this.windows) {
      const newest = stamps[stamps.length - 1];
      if (newest === undefined || now - newest >= WINDOW_MS) this.windows.delete(key);
    }
  }

  /**
   * Consume one slot for the subject.
   * @returns allowed, plus seconds to wait (0 when allowed) for the Retry-After header.
   */
  consume(subject: string): RateLimitDecision {
    if (!this.enabled) return { allowed: true, retryAfterSeconds: 0 };
    const now = Date.now();
    const cutoff = now - WINDOW_MS;
    let stamps = this.windows.get(subject);
    if (!stamps) {
      if (this.windows.size >= MAX_TRACKED_SUBJECTS) {
        this.sweep(now);
      }
      if (this.windows.size >= MAX_TRACKED_SUBJECTS) {
        // Do not evict an active subject (that would reset its budget).
        return { allowed: false, retryAfterSeconds: 60 };
      }
      stamps = [];
      this.windows.set(subject, stamps);
    }
    while (stamps.length > 0 && stamps[0]! <= cutoff) {
      stamps.shift();
    }
    if (stamps.length < this.rpm) {
      stamps.push(now);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const oldest = stamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
}
