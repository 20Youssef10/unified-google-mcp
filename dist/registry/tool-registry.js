import { isRiskAllowed } from '../security/policy.js';
export class ToolRegistry {
    modules = new Map();
    tools = new Map();
    moduleToolCounts = new Map();
    policy;
    enabledModules;
    includeTiers;
    constructor(options) {
        this.policy = options.policy;
        this.enabledModules = options.enabledModules;
        this.includeTiers = options.includeTiers ?? new Set(['core', 'extended', 'generated']);
    }
    registerModule(mod) {
        if (this.enabledModules && mod.category !== 'meta' && !this.enabledModules.has(mod.id)) {
            return;
        }
        const staged = [];
        for (const tool of mod.tools) {
            if (!this.includeTiers.has(tool.tier) ||
                !isRiskAllowed(tool.riskLevel, this.policy) ||
                (this.policy.enabledToolAllowlist && !this.policy.enabledToolAllowlist.has(tool.name))) {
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
    }
    /**
     * Register an individually approved tool (Discovery manifest entries).
     * Returns whether the tool was actually registered (tier / risk / allowlist
     * filters can decline it) and throws on duplicate names — a manifest entry
     * must never silently replace a curated tool of the same name.
     */
    registerDynamicTool(tool) {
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
        return true;
    }
    getTool(name) {
        return this.tools.get(name);
    }
    listTools() {
        return [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    listModules() {
        return [...this.modules.values()].sort((a, b) => a.id.localeCompare(b.id));
    }
    /** Number of tools actually registered for a module (after tier/risk/allowlist filtering). */
    getModuleToolCount(moduleId) {
        return this.moduleToolCounts.get(moduleId) ?? 0;
    }
    getPolicy() {
        return { ...this.policy, enabledToolAllowlist: this.policy.enabledToolAllowlist ? new Set(this.policy.enabledToolAllowlist) : undefined };
    }
}
//# sourceMappingURL=tool-registry.js.map