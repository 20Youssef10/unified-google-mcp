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
  private readonly moduleToolCounts = new Map<string, number>();
  private readonly policy: PolicyConfig;
  private readonly enabledModules?: ReadonlySet<string>;
  private readonly includeTiers: ReadonlySet<ExposureTier>;
  private revision = 0;
  private sortedTools?: readonly ToolDefinition<any>[];

  /** Monotonic revision used to invalidate cached per-request server blueprints (P2-1). */
  get version(): number {
    return this.revision;
  }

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
    this.moduleToolCounts.set(mod.id, staged.length);
    for (const tool of staged) {
      this.tools.set(tool.name, tool);
    }
    this.revision += 1;
    this.sortedTools = undefined;
  }

  /**
   * Register an individually approved tool (Discovery manifest entries).
   * Returns whether the tool was actually registered (tier / risk / allowlist
   * filters can decline it) and throws on duplicate names — a manifest entry
   * must never silently replace a curated tool of the same name.
   */
  registerDynamicTool(tool: ToolDefinition<any>): boolean {
    if (!this.includeTiers.has(tool.tier)) {
      return false;
    }
    if (!isRiskAllowed(tool.riskLevel, this.policy)) {
      return false;
    }
    if (this.policy.enabledToolAllowlist && !this.policy.enabledToolAllowlist.has(tool.name)) {
      return false;
    }
    if (this.tools.has(tool.name)) {
      throw new Error(`Duplicate tool registration detected: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    this.revision += 1;
    this.sortedTools = undefined;
    return true;
  }

  getTool(name: string): ToolDefinition<any> | undefined {
    return this.tools.get(name);
  }

  listTools(): readonly ToolDefinition<any>[] {
    // P2-1: cached sorted order; deterministic tools/list ordering for prompt
    // caching without re-sorting on every HTTP request.
    if (!this.sortedTools) {
      this.sortedTools = [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    return this.sortedTools;
  }

  listModules(): readonly IntegrationModule[] {
    return [...this.modules.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Number of tools actually registered for a module (after tier/risk/allowlist filtering). */
  getModuleToolCount(moduleId: string): number {
    return this.moduleToolCounts.get(moduleId) ?? 0;
  }

  getPolicy(): PolicyConfig {
    return { ...this.policy, enabledToolAllowlist: this.policy.enabledToolAllowlist ? new Set(this.policy.enabledToolAllowlist) : undefined };
  }
}
