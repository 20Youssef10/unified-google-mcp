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
      const err = new Error(`Circuit breaker open for service "${service}" until ${new Date(state.openUntil).toISOString()}.`) as Error & {
        code?: string;
        circuitOpen?: boolean;
      };
      err.code = 'UPSTREAM_ERROR';
      // BUG-2: mark rejections so callers do not count them as new failures.
      err.circuitOpen = true;
      throw err;
    }
  }

  onSuccess(service: string): void {
    if (!this.enabled) return;
    this.states.delete(service);
  }

  onFailure(service: string): void {
    if (!this.enabled) return;
    const now = Date.now();
    const state = this.states.get(service) ?? { failures: 0, openUntil: 0 };
    // BUG-2 defense-in-depth: failures reported while the breaker is open
    // (or in its cooldown) must never extend the outage window.
    if (state.openUntil > now) return;
    state.failures += 1;
    if (state.failures >= this.options.failureThreshold) {
      state.openUntil = now + this.options.cooldownMs;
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
    const now = Date.now();
    const expiresAt = now + this.ttlMs;
    // Overwriting an existing key must not evict an unrelated active entry.
    if (this.entries.has(key)) {
      this.entries.delete(key);
      this.entries.set(key, { value, expiresAt });
      return;
    }
    if (this.maxEntries <= 0) return;
    if (this.entries.size >= this.maxEntries) {
      // BUG-9: purge expired entries before evicting any still-active entry.
      for (const [k, entry] of this.entries) {
        if (entry.expiresAt <= now) this.entries.delete(k);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt });
  }
}

export interface MetricSnapshotRow {
  tool: string;
  status: string;
  count: number;
  durationSumMs: number;
}

export interface MetricsSnapshot {
  startedAtMs: number;
  startedAtUnixNano: string;
  rows: MetricSnapshotRow[];
}

/** Minimal Prometheus-compatible metrics collector. */
export class MetricsCollector {
  private readonly counts = new Map<string, number>();
  private readonly durations = new Map<string, number>();
  private readonly startedAtMs = Date.now();

  private key(tool: string, status: string): string {
    return `${tool}|${status}`;
  }

  observe(tool: string, status: 'ok' | 'error', durationMs: number): void {
    const k = this.key(tool, status);
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    this.durations.set(k, (this.durations.get(k) ?? 0) + durationMs);
  }

  /** Structured snapshot shared by Prometheus and OTLP exports (BUG-8). */
  snapshot(): MetricsSnapshot {
    const keys = new Set<string>([...this.counts.keys(), ...this.durations.keys()]);
    const rows: MetricSnapshotRow[] = [...keys].sort().map((k) => {
      const sep = k.lastIndexOf('|');
      const tool = sep >= 0 ? k.slice(0, sep) : k;
      const status = sep >= 0 ? k.slice(sep + 1) : '';
      return {
        tool,
        status,
        count: this.counts.get(k) ?? 0,
        durationSumMs: this.durations.get(k) ?? 0,
      };
    });
    return {
      startedAtMs: this.startedAtMs,
      // BigInt avoids Number precision loss beyond MAX_SAFE_INTEGER nanoseconds.
      startedAtUnixNano: (BigInt(this.startedAtMs) * 1_000_000n).toString(),
      rows,
    };
  }

  /** Prometheus text exposition format (content type text/plain; version=0.0.4). */
  render(): string {
    const { rows } = this.snapshot();
    const lines: string[] = [
      '# HELP mcp_tool_calls_total Total tool calls by tool and status.',
      '# TYPE mcp_tool_calls_total counter',
    ];
    for (const row of rows) {
      lines.push(`mcp_tool_calls_total{tool="${row.tool}",status="${row.status}"} ${row.count}`);
    }
    lines.push('# HELP mcp_tool_duration_ms_sum Total tool call duration in ms.', '# TYPE mcp_tool_duration_ms_sum counter');
    for (const row of rows) {
      lines.push(`mcp_tool_duration_ms_sum{tool="${row.tool}",status="${row.status}"} ${row.durationSumMs}`);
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
 * The buffer is capped (`maxBufferLines`, oldest records dropped and counted
 * in `droppedCount`). `flush()` runs a single coalesced drain loop so a hung
 * disk write cannot accumulate unbounded queued batches in memory.
 *
 * Rotation is the operator's responsibility: point MCP_AUDIT_SINK_PATH at a
 * log-rotated location (e.g. logrotate copytruncate) or an external agent.
 */
export const DEFAULT_AUDIT_BUFFER_LINES = 10_000;

export class AuditSink {
  private readonly filePath: string;
  private readonly maxBufferLines: number;
  private buffer: string[] = [];
  private flushTimer?: ReturnType<typeof setTimeout>;
  private flushing: Promise<void> = Promise.resolve();
  private draining = false;
  private droppedRecords = 0;

  constructor(filePath: string, maxBufferLines = DEFAULT_AUDIT_BUFFER_LINES) {
    this.filePath = filePath;
    this.maxBufferLines = Math.max(1, Math.floor(maxBufferLines));
  }

  /** Number of records dropped because the bounded buffer overflowed. */
  get droppedCount(): number {
    return this.droppedRecords;
  }

  write(record: Record<string, unknown>): void {
    try {
      this.buffer.push(JSON.stringify(record) + '\n');
      if (this.buffer.length > this.maxBufferLines) {
        const overflow = this.buffer.length - this.maxBufferLines;
        this.buffer.splice(0, overflow);
        this.droppedRecords += overflow;
      }
      if (this.flushTimer === undefined && !this.draining) {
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
    if (!this.draining) {
      this.draining = true;
      this.flushing = this.drain().finally(() => {
        this.draining = false;
      });
    }
    return this.flushing;
  }

  private async drain(): Promise<void> {
    while (this.buffer.length > 0) {
      const lines = this.buffer.splice(0);
      try {
        await mkdir(dirname(this.filePath), { recursive: true });
        await appendFile(this.filePath, lines.join(''), { encoding: 'utf8', mode: 0o600 });
      } catch {
        // best-effort only
      }
    }
  }
}

/**
 * Minimal OTLP/HTTP JSON metrics exporter (P3 #18). Builds cumulative sums
 * for tool call counts and duration totals directly from MetricsCollector's
 * structured snapshot (BUG-8: includes duration metrics and startTimeUnixNano).
 * Best-effort: never throws.
 */
export async function exportMetricsOtlp(endpoint: string, metrics: MetricsCollector): Promise<boolean> {
  try {
    const snap = metrics.snapshot();
    const nowNano = (BigInt(Date.now()) * 1_000_000n).toString();
    const attrs = (row: MetricSnapshotRow) => [
      { key: 'tool', value: { stringValue: row.tool } },
      { key: 'status', value: { stringValue: row.status } },
    ];
    const callPoints = snap.rows.map((row) => ({
      timeUnixNano: nowNano,
      startTimeUnixNano: snap.startedAtUnixNano,
      asInt: String(row.count),
      attributes: attrs(row),
    }));
    const durationPoints = snap.rows.map((row) => ({
      timeUnixNano: nowNano,
      startTimeUnixNano: snap.startedAtUnixNano,
      asDouble: row.durationSumMs,
      attributes: attrs(row),
    }));
    const payload = {
      resourceMetrics: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'unified-google-mcp' } }] },
          scopeMetrics: [
            {
              scope: { name: 'unified-google-mcp', version: '1' },
              metrics: [
                {
                  name: 'mcp_tool_calls_total',
                  sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints: callPoints },
                },
                {
                  name: 'mcp_tool_duration_ms_sum',
                  unit: 'ms',
                  sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints: durationPoints },
                },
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
