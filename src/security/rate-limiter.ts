/**
 * Fixed-window per-subject rate limiter for the HTTP transport.
 * Subjects are authenticated token aliases or remote addresses.
 * A limit of 0 disables limiting entirely.
 */
export interface RateLimiterOptions {
  requestsPerMinute: number;
}

interface WindowState {
  windowStart: number;
  count: number;
}

const WINDOW_MS = 60_000;

export class RateLimiter {
  private readonly rpm: number;
  private readonly windows = new Map<string, WindowState>();

  constructor(options: RateLimiterOptions) {
    this.rpm = Math.max(0, options.requestsPerMinute);
  }

  get enabled(): boolean {
    return this.rpm > 0;
  }

  /**
   * Consume one slot for the subject.
   * @returns allowed, plus seconds to wait (0 when allowed) for the Retry-After header.
   */
  consume(subject: string): { allowed: boolean; retryAfterSeconds: number } {
    if (!this.enabled) return { allowed: true, retryAfterSeconds: 0 };
    const now = Date.now();
    const current = this.windows.get(subject);
    if (!current || now - current.windowStart >= WINDOW_MS) {
      this.windows.set(subject, { windowStart: now, count: 1 });
      if (this.windows.size > 10_000) {
        for (const [key, state] of this.windows) {
          if (now - state.windowStart >= WINDOW_MS) this.windows.delete(key);
        }
      }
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
