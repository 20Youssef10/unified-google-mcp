import { z } from 'zod';
import type { IntegrationModule } from '../integrations/types.js';
import type { ToolRegistry } from '../registry/tool-registry.js';

export function createMetaModule(registry: ToolRegistry): IntegrationModule {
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
    ],
  };
}
