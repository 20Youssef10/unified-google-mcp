import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * P3 #18 — Reliability & operator-facing primitives used by ExecutionEngine
 * and the HTTP transport:
 *   - CircuitBreaker: per-service fail-fast after repeated upstream failures
 *   - IdempotencyStore: deduplicate retried mutating calls by client key
 *   - MetricsCollector: in-process counters/latency sums, rendered as Prometheus
 *   - AuditSink: best-effort JSONL audit sink for compliance retention
 */

export interface CircuitBreakerOptions {
  failureThreshold: number;
  cooldownMs: number;
}

interface CircuitState {
  failures: number;
  openUntil: number;
}

/**
 * Fail-fast circuit breaker keyed by service. Opens after `failureThreshold`
 * consecutive failures for `cooldownMs`; a call after cooldown is allowed
 * through (half-open) and resets the counter on success.
 */
export class CircuitBreaker {
  private readonly states = new Map<string, CircuitState>();
  private readonly options: CircuitBreakerOptions;
  constructor(options: CircuitBreakerOptions) {
    this.options = options;
  }

  get enabled(): boolean {
    return this.options.failureThreshold > 0;
  }

  /** Throws if the circuit is currently open. */
  assertClosed(service: string): void {
    if (!this.enabled) return;
    const state = this.states.get(service);
    if (!state) return;
    if (state.openUntil > Date.now()) {
      const err = new Error(`Circuit breaker open for service "${service}" until ${new Date(state.openUntil).toISOString()}.`);
      (err as Error & { code?: string }).code = 'UPSTREAM_ERROR';
      throw err;
    }
  }

  onSuccess(service: string): void {
    if (!this.enabled) return;
    this.states.delete(service);
  }

  onFailure(service: string): void {
    if (!this.enabled) return;
    const state = this.states.get(service) ?? { failures: 0, openUntil: 0 };
    state.failures += 1;
    if (state.failures >= this.options.failureThreshold) {
      state.openUntil = Date.now() + this.options.cooldownMs;
      state.failures = 0;
    }
    this.states.set(service, state);
  }

  snapshot(): Record<string, { open: boolean; failures: number }> {
    const now = Date.now();
    return Object.fromEntries([...this.states.entries()].map(([k, s]) => [k, { open: s.openUntil > now, failures: s.failures }]));
  }
}

/** Bounded, TTL'd store of completed mutating tool results keyed by idempotency key. */
export class IdempotencyStore {
  private readonly entries = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  constructor(ttlMs = 300_000, maxEntries = 1000) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string): unknown | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: unknown): void {
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

/** Minimal Prometheus-compatible metrics collector. */
export class MetricsCollector {
  private readonly counts = new Map<string, number>();
  private readonly durations = new Map<string, number>();

  private key(tool: string, status: string): string {
    return `${tool}|${status}`;
  }

  observe(tool: string, status: 'ok' | 'error', durationMs: number): void {
    const k = this.key(tool, status);
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    this.durations.set(k, (this.durations.get(k) ?? 0) + durationMs);
  }

  /** Prometheus text exposition format (content type text/plain; version=0.0.4). */
  render(): string {
    const lines: string[] = [
      '# HELP mcp_tool_calls_total Total tool calls by tool and status.',
      '# TYPE mcp_tool_calls_total counter',
    ];
    for (const [k, count] of [...this.counts.entries()].sort()) {
      const [tool, status] = k.split('|');
      lines.push(`mcp_tool_calls_total{tool="${tool}",status="${status}"} ${count}`);
    }
    lines.push('# HELP mcp_tool_duration_ms_sum Total tool call duration in ms.', '# TYPE mcp_tool_duration_ms_sum counter');
    for (const [k, total] of [...this.durations.entries()].sort()) {
      const [tool, status] = k.split('|');
      lines.push(`mcp_tool_duration_ms_sum{tool="${tool}",status="${status}"} ${total}`);
    }
    return lines.join('\n') + '\n';
  }
}

/**
 * Best-effort JSONL audit sink (P2-8 / L-10). Records are buffered and
 * appended asynchronously in batches (no event-loop blocking on the tool hot
 * path), with `0600` file permissions. Never throws — audit retention failure
 * must not break tool execution (the Pino audit log still carries the record).
 *
 * Rotation is the operator's responsibility: point MCP_AUDIT_SINK_PATH at a
 * log-rotated location (e.g. logrotate copytruncate) or an external agent.
 */
export class AuditSink {
  private readonly filePath: string;
  private buffer: string[] = [];
  private flushTimer?: ReturnType<typeof setTimeout>;
  private flushing: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  write(record: Record<string, unknown>): void {
    try {
      this.buffer.push(JSON.stringify(record) + '\n');
      if (this.flushTimer === undefined) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = undefined;
          void this.flush();
        }, 100);
        this.flushTimer.unref?.();
      }
    } catch {
      // best-effort only
    }
  }

  /** Flush buffered records to disk (awaited by tests / shutdown). */
  flush(): Promise<void> {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    const lines = this.buffer.splice(0);
    if (lines.length === 0) return this.flushing;
    this.flushing = this.flushing.then(async () => {
      try {
        await mkdir(dirname(this.filePath), { recursive: true });
        await appendFile(this.filePath, lines.join(''), { encoding: 'utf8', mode: 0o600 });
      } catch {
        // best-effort only
      }
    });
    return this.flushing;
  }
}

/**
 * Minimal OTLP/HTTP JSON metrics exporter (P3 #18). Converts the in-process
 * counters into a single `otlp` metrics push. Best-effort: never throws.
 */
export async function exportMetricsOtlp(endpoint: string, metrics: MetricsCollector): Promise<boolean> {
  try {
    const nowNano = String(Date.now() * 1_000_000);
    // Parse back the rendered Prometheus lines into OTLP data points.
    const points = [];
    for (const line of metrics.render().split('\n')) {
      const match = line.match(/^mcp_tool_calls_total\{tool="([^"]+)",status="([^"]+)"\} (\d+)$/);
      if (match) {
        points.push({
          timeUnixNano: nowNano,
          asInt: match[3],
          attributes: [
            { key: 'tool', value: { stringValue: match[1] } },
            { key: 'status', value: { stringValue: match[2] } },
          ],
        });
      }
    }
    const payload = {
      resourceMetrics: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'unified-google-mcp' } }] },
          scopeMetrics: [
            {
              scope: { name: 'unified-google-mcp', version: '1' },
              metrics: [
                { name: 'mcp_tool_calls_total', sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints: points } },
              ],
            },
          ],
        },
      ],
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
