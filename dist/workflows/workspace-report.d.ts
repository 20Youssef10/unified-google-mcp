import type { IntegrationModule } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
export interface WorkflowStepOutcome {
    step: string;
    tool: string;
    ok: boolean;
    data?: unknown;
    error?: {
        code: string;
        message: string;
    };
}
export declare function runSteps(engine: ExecutionEngine, accountId: string, requestId: string, steps: ReadonlyArray<{
    step: string;
    tool: string;
    args: Record<string, unknown>;
}>): Promise<{
    partialFailure: boolean;
    summary: {
        totalSteps: number;
        succeeded: number;
        failed: number;
    };
    steps: WorkflowStepOutcome[];
}>;
/**
 * Cross-service workflow module (M7).
 * Every step delegates through ExecutionEngine so policy, scopes, retries,
 * and audit logging are never bypassed. Partial failures are reported cleanly.
 */
export declare function createWorkflowModule(getEngine: () => ExecutionEngine): IntegrationModule;
