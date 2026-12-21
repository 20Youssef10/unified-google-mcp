import type { AppLogger } from '../logging/logger.js';
import type { NormalisedToolResult, StreamChunkEvent } from '../integrations/types.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
export interface ExecutionEngineOptions {
    registry: ToolRegistry;
    logger: AppLogger;
    getAuthClient: (accountId: string, requiredScopes: readonly string[]) => Promise<unknown>;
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
export declare class ExecutionEngine {
    private readonly registry;
    private readonly logger;
    private readonly getAuthClient;
    private readonly apiKey?;
    private readonly cseCx?;
    private readonly defaultAccountId;
    private readonly timeoutMs;
    private readonly maxRetries;
    private readonly baseRetryDelayMs;
    private readonly maxBackoffMs;
    constructor(options: ExecutionEngineOptions);
    execute(req: ExecuteRequest): Promise<NormalisedToolResult>;
    private validateArgs;
    private runWithRetry;
}
