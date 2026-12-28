import { randomBytes } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/server';
import type { ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { IntegrationModule, TaskHandleSummary, AnyToolDefinition } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { AppLogger } from '../logging/logger.js';
import { McpPlatformError } from '../engine/errors.js';
import { getRequestAccount } from './request-context.js';

/**
 * MCP Tasks extension (2026-07-28): durable handles for long-running Google
 * operations. Tools that submit genuine LROs (Vertex batch prediction jobs,
 * Vertex supervised tuning jobs) return a `task` handle in their result;
 * `google_task_get` polls the underlying operation through the existing
 * read tools (same engine pipeline: policy gates, auth, audit, retry), and
 * `google_task_cancel` maps to the service's cancel tool when one exists.
 */

export interface McpTaskRecord extends TaskHandleSummary {
  accountId: string;
  tool: string;
  /** Raw result payload the creating tool returned (kept for context). */
  submitted: unknown;
  updatedAt: number;
  pollArgs?: Record<string, unknown>;
  error?: string;
  result?: unknown;
}

interface LroToolConfig {
  /** Key of the operation name in the creating tool's result payload. */
  resultKey: string;
  pollTool: string;
  cancelTool?: string;
  /** Build the poll tool's arguments from the operation name. */
  pollArgs: (operation: string) => Record<string, unknown>;
}

/** Creation tools whose results are genuine long-running Google operations. */
const LRO_TOOLS: Record<string, LroToolConfig> = {
  google_vertex_create_batch_prediction_job: {
    resultKey: 'job',
    pollTool: 'google_vertex_get_batch_prediction_job',
    cancelTool: 'google_vertex_cancel_batch_prediction_job',
    pollArgs: (operation) => ({ name: operation }),
  },
  google_vertex_create_tuning_job: {
    resultKey: 'tuningJob',
    pollTool: 'google_vertex_get_tuning_job',
    cancelTool: 'google_vertex_cancel_tuning_job',
    pollArgs: (operation) => ({ name: operation }),
  },
};

const TASK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Hard cap on tracked task handles (LOW-006) — oldest entries evicted beyond the cap, mirroring the OAuth AS / RateLimiter maps. */
const MAX_TASKS = 5_000;

/** Terminal states across the Vertex/Document AI LRO state machines. */
function isTerminalState(data: unknown): { done: boolean; failed?: boolean; error?: string } {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (record.done === true) {
      const err = typeof record.error === 'object' && record.error !== null
        ? JSON.stringify(record.error)
        : typeof record.error === 'string'
          ? record.error
          : undefined;
      return { done: true, failed: Boolean(err), error: err };
    }
    const state = typeof record.state === 'string' ? record.state : '';
    if (state.endsWith('SUCCEEDED')) return { done: true, failed: false };
    if (state.endsWith('FAILED') || state.endsWith('ERROR')) {
      const err = typeof record.error === 'string' ? record.error : undefined;
      return { done: true, failed: true, error: err ?? `Operation ended in ${state}` };
    }
    if (state.endsWith('CANCELLED')) return { done: true, failed: true, error: 'Operation was cancelled' };
  }
  return { done: false };
}

export class McpTaskManager {
  private readonly tasks = new Map<string, McpTaskRecord>();
  private readonly logger?: AppLogger;
  private seq = 0;

  constructor(logger?: AppLogger) {
    this.logger = logger;
  }

  /**
   * Called after a successful tool execution; creates a durable task handle
   * when the tool is a tracked LRO creation tool. Returns the handle summary
   * to embed in the tool result (or undefined).
   */
  onCreateResult(tool: AnyToolDefinition, accountId: string, data: unknown): TaskHandleSummary | undefined {
    const config = LRO_TOOLS[tool.name];
    if (!config || !data || typeof data !== 'object') return undefined;
    const operation = (data as Record<string, unknown>)[config.resultKey];
    if (typeof operation !== 'string' || operation.length === 0) return undefined;

    const id = `task-${Date.now().toString(36)}-${(this.seq += 1)}-${randomBytes(3).toString('hex')}`;
    const now = Date.now();
    const record: McpTaskRecord = {
      taskId: id,
      status: 'running',
      operation,
      pollTool: config.pollTool,
      cancelTool: config.cancelTool,
      createdAt: new Date(now).toISOString(),
      updatedAt: now,
      accountId,
      tool: tool.name,
      submitted: data,
      pollArgs: config.pollArgs(operation),
    };
    this.tasks.set(id, record);
    // LOW-006: bounded memory — evict the oldest-tracked task handles when
    // the cap is exceeded (the 24h TTL prune alone cannot bound growth on a
    // busy deployment).
    let overflow = this.tasks.size - MAX_TASKS;
    if (overflow > 0) {
      for (const key of this.tasks.keys()) {
        if (overflow <= 0) break;
        this.tasks.delete(key);
        overflow -= 1;
      }
    }
    this.pruneExpired();
    this.logger?.info({ event: 'mcp_task', taskId: id, tool: tool.name, operation }, 'LRO task tracked');
    return this.toSummary(record);
  }

  list(accountId?: string): { count: number; tasks: McpTaskRecord[] } {
    this.pruneExpired();
    // Account isolation (multi-user deployments): without an accountId the
    // caller sees every task — used only by single-user STDIO deployments.
    const tasks = [...this.tasks.values()]
      .filter((t) => (accountId !== undefined ? t.accountId === accountId : true))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return { count: tasks.length, tasks };
  }

  get(taskId: string): McpTaskRecord | undefined {
    return this.tasks.get(taskId);
  }

  /**
   * Poll a task: when the task is still running and has a poll tool, execute
   * that tool through the standard engine pipeline and fold the observation
   * into the task's status. Tasks owned by another account are not visible.
   */
  async poll(taskId: string, engine: ExecutionEngine, accountId?: string, abortSignal?: AbortSignal): Promise<McpTaskRecord | undefined> {
    const record = this.tasks.get(taskId);
    if (!record) return undefined;
    if (accountId !== undefined && record.accountId !== accountId) return undefined;
    if (record.status !== 'running' || !record.pollTool || !record.pollArgs) {
      return { ...record };
    }
    try {
      const observed = await engine.execute({
        toolName: record.pollTool,
        rawArgs: { ...record.pollArgs },
        accountId: record.accountId,
        ...(abortSignal ? { abortSignal } : {}),
      });
      const verdict = isTerminalState(observed.data);
      record.updatedAt = Date.now();
      record.result = observed.data; // kept as the latest (and final) observation
      if (verdict.done) {
        record.status = verdict.failed ? 'failed' : 'completed';
        record.error = verdict.error;
      }
      return { ...record };
    } catch (err) {
      // Polling failures surface as part of the task snapshot, not tool errors:
      // the task stays running and can be retried.
      record.updatedAt = Date.now();
      record.error = err instanceof Error ? err.message : String(err);
      return { ...record };
    }
  }

  /** Cancel a task via the service's cancel tool when wired; marks the local handle cancelled only when the upstream cancel succeeds (or no cancel tool exists). Tasks owned by another account are not cancellable. */
  async cancel(taskId: string, engine: ExecutionEngine, accountId?: string): Promise<McpTaskRecord | undefined> {
    const record = this.tasks.get(taskId);
    if (!record) return undefined;
    if (accountId !== undefined && record.accountId !== accountId) return undefined;
    let upstream: unknown;
    let error: string | undefined;
    if (record.status === 'running' && record.cancelTool && record.operation) {
      try {
        upstream = await engine.execute({
          toolName: record.cancelTool,
          rawArgs: { name: record.operation },
          accountId: record.accountId,
        });
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }
    record.updatedAt = Date.now();
    if (error) {
      // M-02: upstream cancel failed — do not claim the task was cancelled.
      record.error = error;
      this.logger?.warn({ event: 'mcp_task', taskId, cancelled: false, error }, 'LRO task cancel failed upstream');
      return { ...record };
    }
    record.status = 'cancelled';
    record.error = undefined;
    this.logger?.info({ event: 'mcp_task', taskId, cancelled: true }, 'LRO task cancelled');
    return { ...record, result: upstream ? (upstream as { data?: unknown }).data ?? upstream : undefined };
  }

  /** Hook for transports: purge on disconnect. */
  clear(): void {
    this.tasks.clear();
  }

  private toSummary(record: McpTaskRecord): TaskHandleSummary {
    return {
      taskId: record.taskId,
      status: record.status,
      operation: record.operation,
      pollTool: record.pollTool,
      cancelTool: record.cancelTool,
      createdAt: record.createdAt,
    };
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, record] of this.tasks) {
      if (now - record.updatedAt > TASK_MAX_AGE_MS) this.tasks.delete(id);
    }
  }
}

export interface TasksModuleDeps {
  tasks: McpTaskManager;
  getEngine: () => ExecutionEngine;
}

/**
 * P2-2 / C-21 — MCP Tasks extension (`io.modelcontextprotocol/tasks`):
 * register `tasks/get`, `tasks/list`, `tasks/cancel` and `tasks/result`
 * handlers on the underlying MCP server, mapping them onto the existing
 * account-isolated McpTaskManager. Advertised in `server.capabilities.tasks`.
 */
export function registerMcpTasksExtension(
  server: McpServer,
  tasks: McpTaskManager,
  getEngine: () => ExecutionEngine,
  options: { isReadOnly?: () => boolean } = {},
): void {
  const inner = server.server as unknown as {
    setRequestHandler: (
      method: string,
      schema: unknown,
      handler: (req: Record<string, unknown>, ctx: ServerContext) => Promise<unknown>,
    ) => void;
  };
  const view = (record: McpTaskRecord) => ({
    taskId: record.taskId,
    status: record.status,
    tool: record.tool,
    operation: record.operation,
    accountId: record.accountId,
    createdAt: record.createdAt,
    updatedAt: new Date(record.updatedAt).toISOString(),
    ...(record.error !== undefined ? { error: record.error } : {}),
  });
  const account = () => getRequestAccount() ?? 'default';
  const taskIdSchema = z.object({ taskId: z.string().min(1) });

  inner.setRequestHandler('tasks/list', z.object({ cursor: z.string().optional() }).optional(), async () => {
    const all = tasks.list(account());
    return { tasks: all.tasks.map(view), nextCursor: undefined };
  });
  inner.setRequestHandler('tasks/get', taskIdSchema, async (req) => {
    const record = tasks.get(String(req.taskId));
    if (!record || record.accountId !== account()) {
      throw new McpPlatformError('NOT_FOUND', `Unknown task id: ${String(req.taskId)}`);
    }
    return view(record);
  });
  inner.setRequestHandler('tasks/cancel', taskIdSchema, async (req) => {
    // Ops gap 4: fail fast with POLICY_DENIED in READ_ONLY mode instead of
    // resolving a misleading cancelled:false response via a missing cancel tool.
    if (options.isReadOnly?.()) {
      throw new McpPlatformError('POLICY_DENIED', 'tasks/cancel is disabled when READ_ONLY=true.');
    }
    const record = await tasks.cancel(String(req.taskId), getEngine(), account());
    if (!record) {
      throw new McpPlatformError('NOT_FOUND', `Unknown task id: ${String(req.taskId)}`);
    }
    return {
      taskId: record.taskId,
      status: record.status,
      cancelled: record.status === 'cancelled',
      ...(record.error !== undefined ? { error: record.error } : {}),
    };
  });
  inner.setRequestHandler('tasks/result', taskIdSchema, async (req, ctx) => {
    const signal = (ctx.mcpReq as { signal?: AbortSignal } | undefined)?.signal;
    const record = await tasks.poll(String(req.taskId), getEngine(), account(), signal);
    if (!record) {
      throw new McpPlatformError('NOT_FOUND', `Unknown task id: ${String(req.taskId)}`);
    }
    return {
      taskId: record.taskId,
      status: record.status,
      result: record.result,
      ...(record.error !== undefined ? { error: record.error } : {}),
    };
  });
}

export function createTasksModule(deps: TasksModuleDeps): IntegrationModule {
  const { tasks, getEngine } = deps;

  const taskRecordView = (record: McpTaskRecord) => ({
    taskId: record.taskId,
    status: record.status,
    tool: record.tool,
    operation: record.operation,
    accountId: record.accountId,
    createdAt: record.createdAt,
    updatedAt: new Date(record.updatedAt).toISOString(),
    ...(record.error !== undefined ? { error: record.error } : {}),
  });

  return {
    id: 'meta:tasks',
    category: 'meta',
    displayName: 'MCP Tasks (long-running operations)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_task_list',
        service: 'meta',
        title: 'List MCP Tasks',
        description: 'List tracked long-running operation task handles (Vertex batch prediction / tuning jobs) with their current status.',
        inputSchema: z.object({
          status: z.enum(['running', 'completed', 'failed', 'cancelled']).optional().describe('Only tasks in this status.'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const { tasks: all } = tasks.list(ctx.accountId);
          const filtered = input.status ? all.filter((t) => t.status === input.status) : all;
          return {
            count: filtered.length,
            tasks: filtered.map((t) => ({
              ...taskRecordView(t),
              // accountId only surfaces to its owner — never leak other users' aliases.
              accountId: undefined,
              ...(t.accountId === ctx.accountId ? { accountId: t.accountId } : {}),
            })),
          };
        },
      },
      {
        name: 'google_task_get',
        service: 'meta',
        title: 'Get / Poll an MCP Task',
        description: 'Fetch one task by id; if it is still running, polls the underlying Google operation (through the read-tool pipeline) and folds the observed state into the task record before returning it.',
        inputSchema: z.object({
          taskId: z.string().min(1).describe('Task id from the tool result\'s task handle, e.g. task-...'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const record = await tasks.poll(input.taskId, getEngine(), ctx.accountId, ctx.abortSignal);
          if (!record) {
            throw new McpPlatformError('NOT_FOUND', `Unknown task id: ${input.taskId}`);
          }
          return { ...taskRecordView(record), ...(record.result !== undefined ? { lastObservation: record.result } : {}) };
        },
      },
      {
        name: 'google_task_cancel',
        service: 'meta',
        title: 'Cancel an MCP Task',
        description: 'Cancel a running task: calls the service\'s cancel tool (e.g. Vertex job cancel) when wired, then marks the local task handle cancelled. Completed tasks cannot be cancelled.',
        inputSchema: z.object({
          taskId: z.string().min(1),
        }),
        requiredScopes: [],
        riskLevel: 'write',
        tier: 'core',
        async handler(input, ctx) {
          const existing = tasks.get(input.taskId);
          if (!existing || existing.accountId !== ctx.accountId) {
            throw new McpPlatformError('NOT_FOUND', `Unknown task id: ${input.taskId}`);
          }
          if (existing.status !== 'running') {
            return { cancelled: false, reason: `Task already ${existing.status}` };
          }
          const record = await tasks.cancel(input.taskId, getEngine(), ctx.accountId);
          const cancelled = record?.status === 'cancelled';
          return {
            cancelled,
            ...(record ? taskRecordView(record) : {}),
            ...(cancelled ? {} : { error: record?.error ?? 'Upstream cancel did not succeed.' }),
          };
        },
      },
    ],
  };
}
