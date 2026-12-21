import { z } from 'zod';
export function createMetaModule(registry) {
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
        ],
    };
}
//# sourceMappingURL=meta-module.js.map