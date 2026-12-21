import type { ToolDefinition } from '../integrations/types.js';
import { type ApprovedDiscoveryEntry } from './discovery-engine.js';
/**
 * Converts an explicitly approved Discovery manifest entry into a controlled
 * ToolDefinition executed through a strict origin-locked HTTPS adapter.
 */
export declare function buildApprovedDiscoveryTool(entry: ApprovedDiscoveryEntry, fetchFn?: typeof fetch): ToolDefinition<any>;
