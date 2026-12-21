import { isRiskAllowed } from '../security/policy.js';
export class ToolRegistry {
    modules = new Map();
    tools = new Map();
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
        for (const tool of staged) {
            this.tools.set(tool.name, tool);
        }
    }
    registerDynamicTool(tool) {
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
    getTool(name) {
        return this.tools.get(name);
    }
    listTools() {
        return [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    listModules() {
        return [...this.modules.values()].sort((a, b) => a.id.localeCompare(b.id));
    }
    getPolicy() {
        return { ...this.policy, enabledToolAllowlist: this.policy.enabledToolAllowlist ? new Set(this.policy.enabledToolAllowlist) : undefined };
    }
}
//# sourceMappingURL=tool-registry.js.map