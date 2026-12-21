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
    private readonly policy;
    private readonly enabledModules?;
    private readonly includeTiers;
    constructor(options: RegistryOptions);
    registerModule(mod: IntegrationModule): void;
    registerDynamicTool(tool: ToolDefinition<any>): void;
    getTool(name: string): ToolDefinition<any> | undefined;
    listTools(): readonly ToolDefinition<any>[];
    listModules(): readonly IntegrationModule[];
    getPolicy(): PolicyConfig;
}
