import { z } from 'zod';
function jsonSchemaOf(tool) {
    try {
        return z.toJSONSchema(tool.inputSchema);
    }
    catch {
        return { type: 'object', note: 'schema not introspectable' };
    }
}
function compactToolView(tool) {
    return {
        name: tool.name,
        service: tool.service,
        title: tool.title,
        riskLevel: tool.riskLevel,
        description: tool.description.length > 220 ? `${tool.description.slice(0, 217)}...` : tool.description,
    };
}
export function createMetaModule(registry, options = {}) {
    return {
        id: 'meta:core',
        category: 'meta',
        displayName: 'Platform Meta & Health',
        mode: 'direct_rest',
        requiredScopes: [],
        tools: [
            {
                name: 'google_meta_health',
                service: 'meta',
                title: 'Server Health Check',
                description: 'Return runtime health, Node.js version, policy posture, and registered tool count.',
                inputSchema: z.object({}),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler() {
                    const policy = registry.getPolicy();
                    return {
                        status: 'ok',
                        nodeVersion: process.version,
                        readOnly: policy.readOnly,
                        requireConfirmation: policy.requireConfirmation,
                        moduleCount: registry.listModules().length,
                        toolCount: registry.listTools().length,
                    };
                },
            },
            {
                name: 'google_meta_list_modules',
                service: 'meta',
                title: 'List Registered Modules',
                description: 'List enabled Google integration modules and their tool counts and risk postures.',
                inputSchema: z.object({}),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler() {
                    return registry.listModules().map((mod) => ({
                        id: mod.id,
                        displayName: mod.displayName,
                        category: mod.category,
                        mode: mod.mode,
                        toolCount: mod.tools.length,
                        requiredScopes: mod.requiredScopes,
                    }));
                },
            },
            {
                name: 'google_meta_list_tools',
                service: 'meta',
                title: 'List All Tools',
                description: 'List every registered tool with its service, risk level, OAuth scopes and description — useful for discovering what this server can call.',
                inputSchema: z.object({
                    serviceFilter: z.string().optional().describe('Optional substring filter on the service name, e.g. gmail'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input) {
                    const tools = registry
                        .listTools()
                        .filter((t) => !input.serviceFilter || t.service.includes(input.serviceFilter))
                        .map((t) => ({
                        name: t.name,
                        service: t.service,
                        title: t.title,
                        description: t.description,
                        riskLevel: t.riskLevel,
                        tier: t.tier,
                        requiredScopes: t.requiredScopes,
                    }));
                    return { count: tools.length, tools };
                },
            },
            {
                name: 'google_meta_search_tools',
                service: 'meta',
                title: 'Search Tools',
                description: 'Keyword search across tool names, titles, services and descriptions — the compact discovery entry point (e.g. query "gmail label" or "bigquery dry run"). Returns matches without full schemas; fetch the schema with google_meta_get_tool_schema.',
                inputSchema: z.object({
                    query: z.string().min(2).describe('Free-text keyword query matched against name, service, title and description.'),
                    service: z.string().optional().describe('Optional substring filter on the service, e.g. gmail.'),
                    riskLevel: z.enum(['read', 'write', 'destructive', 'external_send']).optional().describe('Only tools of this risk level.'),
                    limit: z.number().int().min(1).max(100).default(20).describe('Maximum number of matches to return.'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input) {
                    const terms = input.query.toLowerCase().split(/\s+/).filter((term) => term.length > 0);
                    const matches = registry
                        .listTools()
                        .filter((t) => {
                        if (input.service && !t.service.includes(input.service))
                            return false;
                        if (input.riskLevel && t.riskLevel !== input.riskLevel)
                            return false;
                        const haystack = `${t.name} ${t.service} ${t.title} ${t.description}`.toLowerCase();
                        return terms.every((term) => haystack.includes(term));
                    })
                        .slice(0, input.limit);
                    return { query: input.query, count: matches.length, tools: matches.map(compactToolView) };
                },
            },
            {
                name: 'google_meta_get_tool_schema',
                service: 'meta',
                title: 'Get Tool Schema',
                description: 'Fetch the exact JSON Schema input contract of one registered tool (fields, types, constraints) before invoking it, so agents only need the schema of the tool they are about to call.',
                inputSchema: z.object({
                    tool: z.string().min(1).describe('Exact registered tool name, e.g. google_gmail_search_messages.'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input) {
                    const tool = registry.getTool(input.tool);
                    if (!tool) {
                        return { error: 'NOT_FOUND', message: `Unknown or disabled tool: ${input.tool}` };
                    }
                    return {
                        name: tool.name,
                        service: tool.service,
                        title: tool.title,
                        description: tool.description,
                        riskLevel: tool.riskLevel,
                        requiredScopes: tool.requiredScopes,
                        inputSchema: jsonSchemaOf(tool),
                    };
                },
            },
            {
                name: 'google_meta_invoke_tool',
                service: 'meta',
                title: 'Invoke Tool by Name',
                description: 'Execute any registered tool by name through the exact same policy-gated pipeline as a direct tools/call — the target tool\'s risk level, OAuth scopes, confirmation gates and audit logging all apply. In READ_ONLY postures only [read] targets are reachable. Primary vehicle for MCP_DEFERRED_TOOLS sessions.',
                inputSchema: z.object({
                    tool: z.string().min(1).describe('Exact registered tool name to execute.'),
                    args: z.record(z.string(), z.unknown()).default({}).describe('Tool arguments (validated against the tool\'s schema).'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const engine = options.getEngine?.();
                    if (!engine) {
                        return { error: 'POLICY_DENIED', message: 'The invoke facade is not wired to an execution engine in this deployment.' };
                    }
                    // Confirmation flows through: when the caller re-invokes with
                    // _confirm: true (or answers the elicitation form), ctx.confirmed
                    // reaches the target tool's policy gate.
                    const result = await engine.execute({
                        toolName: input.tool,
                        rawArgs: { ...input.args },
                        accountId: ctx.accountId,
                        confirmed: ctx.confirmed,
                    });
                    return result.data;
                },
            },
        ],
    };
}
//# sourceMappingURL=meta-module.js.map