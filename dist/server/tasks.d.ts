import type { IntegrationModule, TaskHandleSummary, ToolDefinition } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { AppLogger } from '../logging/logger.js';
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
export declare class McpTaskManager {
    private readonly tasks;
    private readonly logger?;
    private seq;
    constructor(logger?: AppLogger);
    /**
     * Called after a successful tool execution; creates a durable task handle
     * when the tool is a tracked LRO creation tool. Returns the handle summary
     * to embed in the tool result (or undefined).
     */
    onCreateResult(tool: ToolDefinition<any>, accountId: string, data: unknown): TaskHandleSummary | undefined;
    list(): {
        count: number;
        tasks: McpTaskRecord[];
    };
    get(taskId: string): McpTaskRecord | undefined;
    /**
     * Poll a task: when the task is still running and has a poll tool, execute
     * that tool through the standard engine pipeline and fold the observation
     * into the task's status.
     */
    poll(taskId: string, engine: ExecutionEngine): Promise<McpTaskRecord | undefined>;
    /** Cancel a task via the service's cancel tool when wired; always marks the local handle. */
    cancel(taskId: string, engine: ExecutionEngine): Promise<McpTaskRecord | undefined>;
    /** Hook for transports: purge on disconnect. */
    clear(): void;
    private toSummary;
    private pruneExpired;
}
export interface TasksModuleDeps {
    tasks: McpTaskManager;
    getEngine: () => ExecutionEngine;
}
export declare function createTasksModule(deps: TasksModuleDeps): IntegrationModule;
