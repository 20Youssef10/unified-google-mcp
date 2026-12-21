import type { IntegrationModule } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
/**
 * Cross-service GCP inventory workflow: sweeps a project across the
 * cloud:* modules through the ExecutionEngine (policy, scopes, retries
 * and audit logging never bypassed). Partial failures are reported cleanly.
 */
export declare function createCloudInventoryWorkflowModule(getEngine: () => ExecutionEngine): IntegrationModule;
