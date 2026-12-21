import type { ExposureTier, IntegrationModule, ToolDefinition } from '../integrations/types.js';
import { isRiskAllowed, type PolicyConfig } from '../security/policy.js';

export interface RegistryOptions {
  policy: PolicyConfig;
  enabledModules?: ReadonlySet<string>;
  includeTiers?: ReadonlySet<ExposureTier>;
}

export class ToolRegistry {
  private readonly modules = new Map<string, IntegrationModule>();
  private readonly tools = new Map<string, ToolDefinition<any>>();
  private readonly policy: PolicyConfig;
  private readonly enabledModules?: ReadonlySet<string>;
  private readonly includeTiers: ReadonlySet<ExposureTier>;

  constructor(options: RegistryOptions) {
    this.policy = options.policy;
    this.enabledModules = options.enabledModules;
    this.includeTiers = options.includeTiers ?? new Set<ExposureTier>(['core', 'extended', 'generated']);
  }

  registerModule(mod: IntegrationModule): void {
    if (this.enabledModules && mod.category !== 'meta' && !this.enabledModules.has(mod.id)) {
      return;
    }
    const staged: ToolDefinition<any>[] = [];
    for (const tool of mod.tools) {
      if (
        !this.includeTiers.has(tool.tier) ||
        !isRiskAllowed(tool.riskLevel, this.policy) ||
        (this.policy.enabledToolAllowlist && !this.policy.enabledToolAllowlist.has(tool.name))
      ) {
        continue;
      }
      if (this.tools.has(tool.name) || staged.some((s) => s.name === tool.name)) {
        throw new Error(`Duplicate tool registration detected: ${tool.name}`);
      }
      staged.push(tool);
    }
    this.modules.set(mod.id, mod);
    for (const tool of staged) {
      this.tools.set(tool.name, tool);
    }
  }

  registerDynamicTool(tool: ToolDefinition<any>): void {
    if (!this.includeTiers.has(tool.tier)) {
      return;
    }
    if (!isRiskAllowed(tool.riskLevel, this.policy)) {
      return;
    }
    if (this.policy.enabledToolAllowlist && !this.policy.enabledToolAllowlist.has(tool.name)) {
      return;
    }
    this.tools.set(tool.name, tool);
  }

  getTool(name: string): ToolDefinition<any> | undefined {
    return this.tools.get(name);
  }

  listTools(): readonly ToolDefinition<any>[] {
    return [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  listModules(): readonly IntegrationModule[] {
    return [...this.modules.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  getPolicy(): PolicyConfig {
    return { ...this.policy, enabledToolAllowlist: this.policy.enabledToolAllowlist ? new Set(this.policy.enabledToolAllowlist) : undefined };
  }
}
