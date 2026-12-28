import type { z } from 'zod';
import type { GoogleAuth, OAuth2Client } from 'google-auth-library';
import type { AppLogger } from '../logging/logger.js';

export type RiskLevel = 'read' | 'write' | 'destructive' | 'external_send';

export type ExposureTier = 'core' | 'extended' | 'generated';

export type IntegrationMode = 'official_mcp' | 'direct_rest' | 'hybrid' | 'generated';

/**
 * The credential-bearing client a tool handler receives from `getAuthClient`:
 * the per-account OAuth2 client (user consent) or the ADC `GoogleAuth` wrapper
 * (service deployments). Both satisfy the `auth` option of googleapis clients
 * (INFO-001: previously `unknown`, forcing an `as any` at every callsite).
 */
export type GoogleAuthClient = GoogleAuth | OAuth2Client;

export interface ExecutionContext {
  accountId: string;
  requestId: string;
  logger: AppLogger;
  confirmed: boolean;
  abortSignal: AbortSignal;
  getAuthClient: (requiredScopes: readonly string[]) => Promise<GoogleAuthClient>;
  apiKey?: string;
  cseCx?: string;
  /** Optional progress reporter wired to the MCP progressToken of the originating request. */
  notifyProgress?: (progress: number, total?: number) => void;
  /**
   * Optional streaming-channel reporter. Present only when the caller passed
   * `_stream: true` for a stream-capable tool; each upstream chunk is
   * delivered to the client as it arrives (MCP notifications/message stream
   * events, which ride the open SSE response on HTTP) instead of only being
   * aggregated into the final tool result.
   */
  notifyStreamChunk?: (chunk: StreamChunkEvent) => void;
}

/** One chunk emitted through the streaming tool-result channel. */
export interface StreamChunkEvent {
  tool: string;
  index: number;
  delta: string;
  cumulativeChars: number;
}

/**
 * Durable MCP Task handle returned by tools that kick off tracked long-running
 * Google operations (Vertex batch prediction / tuning jobs). Poll with
 * `google_task_get`, list with `google_task_list`, cancel with
 * `google_task_cancel`.
 */
export interface TaskHandleSummary {
  taskId: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  /** Operation/resource name of the underlying Google operation. */
  operation?: string;
  /** Tool to poll the operation with (already wired into google_task_get). */
  pollTool?: string;
  cancelTool?: string;
  createdAt: string;
}

export interface ToolDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  service: string;
  title: string;
  description: string;
  inputSchema: TInput;
  requiredScopes: readonly string[];
  riskLevel: RiskLevel;
  tier: ExposureTier;
  /**
   * True when the call incurs Google billing or quota spend even though it
   * does not mutate user state (generative AI, Vision, Speech, TTS, Document
   * AI OCR, BigQuery scans). H-03: such tools are classified `write` so that
   * READ_ONLY does not expose them, and are never cached as reads. This flag
   * marks the ones where the classification is a billing decision rather
   * than a state-mutation one.
   */
  billable?: boolean;
  /**
   * S-03: require explicit confirmation even when the risk level is `write`.
   * Used for high-blast-radius actions (code deployment, log sinks, IAM keys,
   * account takeover primitives) that do not delete anything but can exfiltrate
   * data or execute arbitrary code.
   */
  confirm?: boolean;
  /**
   * Optional explicit read-only annotation override (C-13/P2-4). When set,
   * the MCP `readOnlyHint` reflects actual behaviour rather than the overloaded
   * riskLevel (which also encodes billing/scope decisions).
   */
  readOnlyHint?: boolean;
  handler: (input: z.infer<TInput>, ctx: ExecutionContext) => Promise<unknown>;
}

/**
 * Erased tool definition used at module/registry boundaries where the concrete
 * Zod input schema is not statically known. Handlers remain runtime-validated
 * by ExecutionEngine before invocation; this alias is the single documented
 * erasure point so individual tool modules need no explicit `any`.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type AnyToolDefinition = ToolDefinition<any>;

export interface IntegrationModule {
  id: string;
  category: 'workspace' | 'cloud' | 'firebase' | 'maps' | 'media' | 'developer' | 'meta' | 'workflow' | 'ai' | 'services' | 'platforms';
  displayName: string;
  mode: IntegrationMode;
  requiredScopes: readonly string[];
  tools: readonly AnyToolDefinition[];
  healthCheck?: () => Promise<{ ok: boolean; detail?: string }>;
}

export interface NormalisedToolResult {
  ok: true;
  service: string;
  tool: string;
  data: unknown;
  untrustedContent?: boolean;
  pagination?: {
    nextPageToken?: string;
    hasMore: boolean;
  };
  /** Present when the tool started a tracked long-running operation. */
  task?: TaskHandleSummary;
  /** Present when a mutating call was answered from the idempotency store (M-17). */
  replayed?: boolean;
}

export interface NormalisedToolError {
  ok: false;
  code:
    | 'AUTH_REQUIRED'
    | 'SCOPE_DENIED'
    | 'RATE_LIMITED'
    | 'INVALID_ARGUMENT'
    | 'NOT_FOUND'
    | 'TIMEOUT'
    | 'CONFIRMATION_REQUIRED'
    | 'POLICY_DENIED'
    | 'UPSTREAM_ERROR';
  message: string;
  retryable: boolean;
  /** Server-provided Retry-After delay (ms) on 429, when Google supplied one. */
  retryAfterMs?: number;
  details?: unknown;
}
