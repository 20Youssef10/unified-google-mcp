import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppLogger } from '../logging/logger.js';
import type { NormalisedToolResult, GoogleAuthClient, StreamChunkEvent, AnyToolDefinition } from '../integrations/types.js';
import { enforceToolPolicy } from '../security/policy.js';
import { AuditSink, CircuitBreaker, IdempotencyStore, MetricsCollector } from './reliability.js';
import { enforceToolPolicyRule, type ToolPolicyFile } from '../security/tool-policy-file.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
import { McpPlatformError, normaliseError } from './errors.js';

export interface ExecutionEngineOptions {
  registry: ToolRegistry;
  logger: AppLogger;
  getAuthClient: (accountId: string, requiredScopes: readonly string[], options?: { readOnly?: boolean }) => Promise<GoogleAuthClient>;
  apiKey?: string;
  cseCx?: string;
  defaultAccountId?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxBackoffMs?: number;
  /** P3 #18: optional reliability/governance features (all default off). */
  policyFile?: ToolPolicyFile;
  dryRun?: boolean;
  circuitBreaker?: CircuitBreaker;
  idempotencyStore?: IdempotencyStore;
  idempotencyTtlMs?: number;
  metrics?: MetricsCollector;
  auditSink?: AuditSink;
}

export interface ExecuteRequest {
  toolName: string;
  rawArgs: Record<string, unknown>;
  accountId?: string;
  confirmed?: boolean;
  requestId?: string;
  abortSignal?: AbortSignal;
  /** Progress reporter for the originating MCP request (no-op when no progressToken was supplied). */
  notifyProgress?: (progress: number, total?: number) => void;
  /** Streaming-channel reporter for chunked tool results (present only when the caller passed `_stream: true`). */
  notifyStreamChunk?: (chunk: StreamChunkEvent) => void;
}

/** Deterministic JSON with sorted object keys, used for the idempotency key (M-17). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function hashCanonicalArgs(args: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(args), 'utf8').digest('hex').slice(0, 32);
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {  if (signal.aborted) {
    return Promise.reject(new McpPlatformError('TIMEOUT', 'Request aborted or timed out.', { retryable: true }));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new McpPlatformError('TIMEOUT', 'Upstream request timed out.', { retryable: true }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export class ExecutionEngine {
  private readonly registry: ToolRegistry;
  private readonly logger: AppLogger;
  private readonly getAuthClient: (accountId: string, requiredScopes: readonly string[], options?: { readOnly?: boolean }) => Promise<GoogleAuthClient>;
  private readonly apiKey?: string;
  private readonly cseCx?: string;
  private readonly defaultAccountId: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxBackoffMs: number;
  private readonly policyFile?: ToolPolicyFile;
  private readonly dryRun: boolean;
  private readonly circuitBreaker: CircuitBreaker;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly metrics: MetricsCollector;
  private readonly auditSink?: AuditSink;

  constructor(options: ExecutionEngineOptions) {
    this.registry = options.registry;
    this.logger = options.logger;
    this.getAuthClient = options.getAuthClient;
    this.apiKey = options.apiKey;
    this.cseCx = options.cseCx;
    this.defaultAccountId = options.defaultAccountId ?? 'default';
    this.timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 30_000;
    this.maxRetries = options.maxRetries !== undefined && options.maxRetries >= 0 ? options.maxRetries : 2;
    this.baseRetryDelayMs = options.baseRetryDelayMs && options.baseRetryDelayMs > 0 ? options.baseRetryDelayMs : 150;
    this.maxBackoffMs = options.maxBackoffMs && options.maxBackoffMs > 0 ? options.maxBackoffMs : 10_000;
    this.policyFile = options.policyFile;
    this.dryRun = options.dryRun ?? false;
    this.circuitBreaker = options.circuitBreaker ?? new CircuitBreaker({ failureThreshold: 0, cooldownMs: 30_000 });
    this.idempotencyStore = options.idempotencyStore ?? new IdempotencyStore(options.idempotencyTtlMs ?? 300_000);
    this.metrics = options.metrics ?? new MetricsCollector();
    this.auditSink = options.auditSink;
  }

  /** Exposed for the HTTP /metrics endpoint (P3 #18). */
  get metricsCollector(): MetricsCollector {
    return this.metrics;
  }

  /** Graceful-shutdown cleanup (BUG-4): close policy watcher, flush buffered audit records. */
  async close(): Promise<void> {
    this.policyFile?.close();
    await this.auditSink?.flush().catch(() => undefined);
  }

  /**
   * S-09: cheap policy pre-flight used before a response-cache lookup. Runs
   * argument validation and the allowlist / read-only / policy-file gates so a
   * hot-reloaded deny rule takes effect even when a cached read exists.
   */
  preflightPolicy(toolName: string, rawArgs: Record<string, unknown>, confirmed = false): void {
    const tool = this.registry.getTool(toolName);
    if (!tool) {
      throw new McpPlatformError('NOT_FOUND', `Unknown or disabled tool: ${toolName}`);
    }
    const cleanArgs: Record<string, unknown> = { ...rawArgs };
    delete cleanArgs._confirm;
    delete cleanArgs._account;
    delete cleanArgs._stream;
    delete cleanArgs._idempotencyKey;
    const parsed = this.validateArgs(tool, cleanArgs);
    const parsedRecord = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : cleanArgs;
    enforceToolPolicy(tool, parsedRecord, this.registry.getPolicy(), confirmed || rawArgs._confirm === true);
    if (this.policyFile) {
      enforceToolPolicyRule(tool.name, this.policyFile.current()[tool.name], parsedRecord, confirmed || rawArgs._confirm === true);
    }
  }

  async execute(req: ExecuteRequest): Promise<NormalisedToolResult> {
    const requestId = req.requestId ?? randomUUID();
    const accountId = req.accountId ?? this.defaultAccountId;
    const startedAt = Date.now();
    const tool = this.registry.getTool(req.toolName);

    const childLogger = this.logger.child({
      requestId,
      toolName: req.toolName,
      service: tool?.service ?? 'unknown',
      accountId,
    });

    if (!tool) {
      childLogger.warn({ event: 'tool_audit', status: 'error', code: 'NOT_FOUND' }, 'Unknown or disabled tool');
      throw new McpPlatformError('NOT_FOUND', `Unknown or disabled tool: ${req.toolName}`);
    }

    const safeRawArgs = req.rawArgs && typeof req.rawArgs === 'object' ? req.rawArgs : {};
    const explicitConfirm = req.confirmed === true || safeRawArgs._confirm === true;
    const cleanArgs: Record<string, unknown> = { ...safeRawArgs };
    delete cleanArgs._confirm;
    delete cleanArgs._account;
    delete cleanArgs._stream;
    const idempotencyKey = typeof cleanArgs._idempotencyKey === 'string' ? cleanArgs._idempotencyKey : undefined;
    delete cleanArgs._idempotencyKey;

    try {
      const parsedArgs = this.validateArgs(tool, cleanArgs);
      enforceToolPolicy(
        tool,
        parsedArgs && typeof parsedArgs === 'object' ? (parsedArgs as Record<string, unknown>) : cleanArgs,
        this.registry.getPolicy(),
        explicitConfirm,
      );
      // P3 #18: per-tool policy file (hot-reloaded, fail-closed).
      if (this.policyFile) {
        const rules = this.policyFile.current();
        enforceToolPolicyRule(
          tool.name,
          rules[tool.name],
          parsedArgs && typeof parsedArgs === 'object' ? (parsedArgs as Record<string, unknown>) : cleanArgs,
          explicitConfirm,
        );
      }
      req.notifyProgress?.(30, 100);

      // P3 #18: dry-run mode — plan without executing mutating tools.
      if (this.dryRun && tool.riskLevel !== 'read') {
        const plan = {
          dryRun: true,
          wouldExecute: false,
          tool: tool.name,
          riskLevel: tool.riskLevel,
          requiredScopes: tool.requiredScopes,
          planArgs: parsedArgs,
        };
        const durationMs = Date.now() - startedAt;
        this.metrics.observe(tool.name, 'ok', durationMs);
        this.auditSink?.write({ event: 'tool_audit', requestId, accountId, toolName: tool.name, status: 'dry-run', durationMs, time: new Date().toISOString() });
        return { ok: true, service: tool.service, tool: tool.name, data: plan, untrustedContent: false };
      }

      // P3 #18: idempotency — return the earlier result for a repeated key.
      // M-17: canonical arguments are hashed into the key so reusing a key
      // with different arguments cannot return a stale result.
      const idemCacheKey =
        idempotencyKey && tool.riskLevel !== 'read'
          ? `${accountId}:${tool.name}:${idempotencyKey}:${hashCanonicalArgs(cleanArgs)}`
          : undefined;
      if (idemCacheKey) {
        const cached = this.idempotencyStore.get(idemCacheKey);
        if (cached !== undefined) {
          return {
            ok: true,
            service: tool.service,
            tool: tool.name,
            data: cached,
            untrustedContent: tool.service !== 'meta',
            replayed: true,
          };
        }
      }
      this.circuitBreaker.assertClosed(tool.service);

      const data = await this.runWithRetry(
        tool,
        parsedArgs,
        {
          accountId,
          requestId,
          logger: childLogger,
          confirmed: explicitConfirm,
          getAuthClient: (scopes) => this.getAuthClient(accountId, scopes, { readOnly: tool.riskLevel === 'read' }),
          apiKey: this.apiKey,
          cseCx: this.cseCx,
          notifyProgress: req.notifyProgress,
          notifyStreamChunk: req.notifyStreamChunk,
        },
        req.abortSignal,
      );

      const durationMs = Date.now() - startedAt;
      childLogger.info(
        { event: 'tool_audit', riskLevel: tool.riskLevel, confirmed: explicitConfirm, durationMs, status: 'ok' },
        'Tool executed',
      );
      this.circuitBreaker.onSuccess(tool.service);
      this.metrics.observe(tool.name, 'ok', durationMs);
      if (idemCacheKey) this.idempotencyStore.set(idemCacheKey, data);
      this.auditSink?.write({
        event: 'tool_audit', time: new Date().toISOString(), requestId, accountId,
        toolName: tool.name, riskLevel: tool.riskLevel, confirmed: explicitConfirm, durationMs, status: 'ok',
      });

      return {
        ok: true,
        service: tool.service,
        tool: tool.name,
        data,
        // S-08: untrusted-content marking follows payload origin, not risk
        // level. Every Google/API-backed tool returns external data; only
        // server-generated meta tools are exempt.
        untrustedContent: tool.service !== 'meta',
      };
    } catch (error) {
      const normalised = normaliseError(error);
      // BUG-2: circuit-open rejections are not new upstream failures — counting
      // them would re-open/extend the breaker indefinitely under traffic.
      const circuitOpen = (error as { circuitOpen?: boolean } | null)?.circuitOpen === true;
      if (!circuitOpen && (normalised.code === 'UPSTREAM_ERROR' || normalised.code === 'RATE_LIMITED' || normalised.code === 'TIMEOUT')) {
        this.circuitBreaker.onFailure(tool.service);
      }
      const durationMs = Date.now() - startedAt;
      childLogger.warn(
        {
          event: 'tool_audit',
          riskLevel: tool.riskLevel,
          confirmed: explicitConfirm,
          durationMs,
          status: 'error',
          code: normalised.code,
        },
        'Tool execution failed',
      );
      this.metrics.observe(tool.name, 'error', durationMs);
      this.auditSink?.write({
        event: 'tool_audit', time: new Date().toISOString(), requestId, accountId,
        toolName: tool.name, riskLevel: tool.riskLevel, confirmed: explicitConfirm, durationMs, status: 'error', code: normalised.code,
      });
      throw normalised;
    }
  }

  private validateArgs(tool: AnyToolDefinition, args: Record<string, unknown>): unknown {
    const result = tool.inputSchema.safeParse(args);
    if (!result.success) {
      throw new McpPlatformError('INVALID_ARGUMENT', `Invalid arguments for "${tool.name}"`, {
        details: z.prettifyError ? z.prettifyError(result.error) : result.error.issues,
      });
    }
    return result.data;
  }

  private async runWithRetry(
    tool: AnyToolDefinition,
    parsedArgs: unknown,
    ctxBase: {
      accountId: string;
      requestId: string;
      logger: AppLogger;
      confirmed: boolean;
      getAuthClient: (requiredScopes: readonly string[]) => Promise<GoogleAuthClient>;
      apiKey?: string;
      cseCx?: string;
      notifyProgress?: (progress: number, total?: number) => void;
      notifyStreamChunk?: (chunk: StreamChunkEvent) => void;
    },
    callerSignal?: AbortSignal,
  ): Promise<unknown> {
    ctxBase.notifyProgress?.(50, 100);
    let attempt = 0;
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onCallerAbort = () => controller.abort();
      if (callerSignal) {
        if (callerSignal.aborted) {
          clearTimeout(timer);
          throw new McpPlatformError('TIMEOUT', 'Execution cancelled by caller.', { retryable: false });
        }
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
      try {
        return await raceWithAbort(
          tool.handler(parsedArgs, {
            ...ctxBase,
            abortSignal: controller.signal,
          }),
          controller.signal,
        );
      } catch (error) {
        const normalised = normaliseError(error);
        // M-08: only reads are safe to retry. A 429 on an external_send or
        // write tool may be returned after the upstream accepted the call
        // (quota accounting), so retrying can double-send mail, chat, FCM or
        // enqueue a duplicate task. Reads are idempotent by nature.
        const safeToRetry =
          !callerSignal?.aborted &&
          normalised.retryable &&
          tool.riskLevel === 'read';
        if (!safeToRetry || attempt >= this.maxRetries) {
          throw normalised;
        }
        attempt += 1;
        // GAP-3.2-4: prefer Google's Retry-After (bounded to 30 s so a
        // hostile/incorrect header cannot hang the call) over exponential
        // backoff for rate-limited reads.
        const fallback = this.baseRetryDelayMs * 2 ** (attempt - 1);
        const requested = normalised.retryAfterMs ?? fallback;
        const capped = Math.min(requested, Math.min(Math.max(this.maxBackoffMs, 1), 30_000));
        const jitter = Math.floor(Math.random() * Math.max(10, Math.floor(capped * 0.2)));
        await new Promise<void>((resolve) => {
          const onAbort = () => {
            clearTimeout(sleepTimer);
            resolve();
          };
          // Remove the abort listener when the timer completes normally so
          // retries cannot leak listeners on a long-lived caller signal.
          const sleepTimer = setTimeout(() => {
            callerSignal?.removeEventListener('abort', onAbort);
            resolve();
          }, capped + jitter);
          if (callerSignal) {
            callerSignal.addEventListener('abort', onAbort, { once: true });
          }
        });
      } finally {
        clearTimeout(timer);
        if (callerSignal) {
          callerSignal.removeEventListener('abort', onCallerAbort);
        }
      }
    }
  }
}
