import type { IntegrationModule } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
/**
 * Progressive tool discovery (P1 / context-window scaling): instead of every
 * client having to absorb the full 300+ tool schemas in `tools/list`, agents
 * can search the catalogue compactly (`google_meta_search_tools`), pull the
 * exact input schema on demand (`google_meta_get_tool_schema`), and invoke
 * through the same policy-gated pipeline (`google_meta_invoke_tool`). With
 * `MCP_DEFERRED_TOOLS=true` only these meta tools are exposed over MCP, so
 * prompt-token cost stays flat while the full surface stays reachable.
 */
/** Tools whose results stream chunk-by-chunk (the only ones carrying `_stream` when called directly). */
export declare const STREAMING_TOOLS: ReadonlySet<string>;
export interface MetaModuleOptions {
    /** Lazily resolved engine for the invoke facade (avoids registration cycles). */
    getEngine?: () => ExecutionEngine;
}
export declare function createMetaModule(registry: ToolRegistry, options?: MetaModuleOptions): IntegrationModule;
