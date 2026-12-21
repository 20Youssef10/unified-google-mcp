import type { ExposureTier, IntegrationModule, ToolDefinition } from '../integrations/types.js';
import { type PolicyConfig } from '../security/policy.js';
export interface RegistryOptions {
    policy: PolicyConfig;
    enabledModules?: ReadonlySet<string>;
    includeTiers?: ReadonlySet<ExposureTier>;
}
export declare class ToolRegistry {
    private readonly modules;
    private readonly tools;
    private readonly moduleToolCounts;
    private readonly policy;
    private readonly enabledModules?;
    private readonly includeTiers;
    constructor(options: RegistryOptions);
    registerModule(mod: IntegrationModule): void;
    /**
     * Register an individually approved tool (Discovery manifest entries).
     * Returns whether the tool was actually registered (tier / risk / allowlist
     * filters can decline it) and throws on duplicate names — a manifest entry
     * must never silently replace a curated tool of the same name.
     */
    registerDynamicTool(tool: ToolDefinition<any>): boolean;
    getTool(name: string): ToolDefinition<any> | undefined;
    listTools(): readonly ToolDefinition<any>[];
    listModules(): readonly IntegrationModule[];
    /** Number of tools actually registered for a module (after tier/risk/allowlist filtering). */
    getModuleToolCount(moduleId: string): number;
    getPolicy(): PolicyConfig;
}
