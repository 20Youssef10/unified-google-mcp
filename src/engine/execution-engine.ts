import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppLogger } from '../logging/logger.js';
import type { NormalisedToolResult, GoogleAuthClient, StreamChunkEvent, ToolDefinition } from '../integrations/types.js';
import { enforceToolPolicy } from '../security/policy.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
import { McpPlatformError, normaliseError } from './errors.js';

export interface ExecutionEngineOptions {
  registry: ToolRegistry;
  logger: AppLogger;
  getAuthClient: (accountId: string, requiredScopes: readonly string[]) => Promise<GoogleAuthClient>;
  apiKey?: string;
  cseCx?: string;
  defaultAccountId?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxBackoffMs?: number;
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

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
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
  private readonly getAuthClient: (accountId: string, requiredScopes: readonly string[]) => Promise<GoogleAuthClient>;
  private readonly apiKey?: string;
  private readonly cseCx?: string;
  private readonly defaultAccountId: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxBackoffMs: number;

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

    try {
      const parsedArgs = this.validateArgs(tool, cleanArgs);
      enforceToolPolicy(
        tool,
        parsedArgs && typeof parsedArgs === 'object' ? (parsedArgs as Record<string, unknown>) : cleanArgs,
        this.registry.getPolicy(),
        explicitConfirm,
      );
      req.notifyProgress?.(30, 100);

      const data = await this.runWithRetry(
        tool,
        parsedArgs,
        {
          accountId,
          requestId,
          logger: childLogger,
          confirmed: explicitConfirm,
          getAuthClient: (scopes) => this.getAuthClient(accountId, scopes),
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

      return {
        ok: true,
        service: tool.service,
        tool: tool.name,
        data,
        untrustedContent: tool.riskLevel === 'read' && tool.service !== 'meta',
      };
    } catch (error) {
      const normalised = normaliseError(error);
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
      throw normalised;
    }
  }

  private validateArgs(tool: ToolDefinition<any>, args: Record<string, unknown>): unknown {
    const result = tool.inputSchema.safeParse(args);
    if (!result.success) {
      throw new McpPlatformError('INVALID_ARGUMENT', `Invalid arguments for "${tool.name}"`, {
        details: z.prettifyError ? z.prettifyError(result.error) : result.error.issues,
      });
    }
    return result.data;
  }

  private async runWithRetry(
    tool: ToolDefinition<any>,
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
        const safeToRetry =
          !callerSignal?.aborted &&
          normalised.retryable &&
          (tool.riskLevel === 'read' || normalised.code === 'RATE_LIMITED');
        if (!safeToRetry || attempt >= this.maxRetries) {
          throw normalised;
        }
        attempt += 1;
        const uncapped = this.baseRetryDelayMs * 2 ** (attempt - 1);
        const capped = Math.min(uncapped, this.maxBackoffMs);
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
