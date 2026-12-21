import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
import { EncryptedFileTokenStore } from '../auth/encrypted-token-store.js';
import { OAuthManager } from '../auth/oauth-manager.js';
import { ToolRegistry } from '../registry/tool-registry.js';
import { ExecutionEngine } from '../engine/execution-engine.js';
import { McpPlatformError } from '../engine/errors.js';
import { gmailModule } from '../integrations/workspace/gmail.js';
import { driveModule } from '../integrations/workspace/drive.js';
import { calendarModule, docsModule, sheetsModule } from '../integrations/workspace/docs-sheets-calendar.js';
import { chatModule, peopleModule, slidesModule, tasksModule } from '../integrations/workspace/extended.js';
import { bigqueryModule, cloudLoggingModule, cloudStorageModule } from '../integrations/cloud/gcp.js';
import { createMapsModule } from '../integrations/maps/maps.js';
import { youtubeModule } from '../integrations/media/youtube.js';
import { developerKnowledgeModule } from '../integrations/developer/developer-knowledge.js';
import { createDiscoveryMetaModule, loadApprovedManifest } from '../discovery/discovery-engine.js';
import { buildApprovedDiscoveryTool } from '../discovery/rest-adapter.js';
import { createMetaModule } from './meta-module.js';
import { createWorkflowModule } from '../workflows/workspace-report.js';

export interface SharedPlatform {
  registry: ToolRegistry;
  engine: ExecutionEngine;
  oauthManager: OAuthManager;
}

export interface PlatformRuntime extends SharedPlatform {
  server: McpServer;
}

export interface CreatePlatformOptions {
  config: AppConfig;
  logger: AppLogger;
  fetchFn?: typeof fetch;
}

export function createSharedPlatform(options: CreatePlatformOptions): SharedPlatform {
  const { config, logger } = options;

  const tokenStore = config.GOOGLE_MCP_MASTER_KEY
    ? new EncryptedFileTokenStore(config.GOOGLE_MCP_TOKEN_STORE_PATH, config.GOOGLE_MCP_MASTER_KEY)
    : undefined;

  const oauthManager = new OAuthManager({
    clientId: config.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: config.GOOGLE_OAUTH_REDIRECT_URI,
    tokenStore,
  });

  const registry = new ToolRegistry({
    policy: {
      readOnly: config.READ_ONLY,
      requireConfirmation: config.REQUIRE_CONFIRMATION,
    },
    enabledModules: new Set(config.ENABLED_MODULES),
  });

  let engineRef!: ExecutionEngine;
  engineRef = new ExecutionEngine({
    registry,
    logger,
    getAuthClient: (accountId, requiredScopes) =>
      oauthManager.getAuthenticatedClient(accountId, requiredScopes),
    apiKey: config.GOOGLE_API_KEY,
  });

  registry.registerModule(createMetaModule(registry));
  registry.registerModule(createDiscoveryMetaModule(options.fetchFn));
  registry.registerModule(gmailModule);
  registry.registerModule(driveModule);
  registry.registerModule(docsModule);
  registry.registerModule(sheetsModule);
  registry.registerModule(calendarModule);
  registry.registerModule(slidesModule);
  registry.registerModule(tasksModule);
  registry.registerModule(chatModule);
  registry.registerModule(peopleModule);
  registry.registerModule(cloudStorageModule);
  registry.registerModule(bigqueryModule);
  registry.registerModule(cloudLoggingModule);
  registry.registerModule(createMapsModule(options.fetchFn));
  registry.registerModule(youtubeModule);
  registry.registerModule(developerKnowledgeModule);
  registry.registerModule(createWorkflowModule(() => engineRef));

  return { registry, engine: engineRef, oauthManager };
}

export function buildMcpServer(shared: SharedPlatform): McpServer {
  const server = new McpServer(
    {
      name: 'unified-google-ecosystem-mcp',
      version: '0.1.0',
    },
    {
      capabilities: { tools: {} },
    },
  );

  for (const tool of shared.registry.listTools()) {
    const wrappedSchema =
      tool.inputSchema instanceof z.ZodObject
        ? tool.inputSchema.extend({
            _account: z.string().optional().describe('Optional Google account alias (defaults to "default").'),
            _confirm: z
              .boolean()
              .optional()
              .describe('Explicit confirmation flag required for destructive/external_send tools.'),
          })
        : tool.inputSchema;

    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: `[${tool.riskLevel}] ${tool.description}`,
        inputSchema: wrappedSchema,
        annotations: {
          title: tool.title,
          readOnlyHint: tool.riskLevel === 'read',
          destructiveHint: tool.riskLevel === 'destructive' || tool.riskLevel === 'external_send',
          idempotentHint: tool.riskLevel === 'read',
          openWorldHint: tool.service !== 'meta',
        },
      },
      async (rawArgs: unknown) => {
        try {
          const args = (rawArgs ?? {}) as Record<string, unknown>;
          const accountId = typeof args._account === 'string' ? args._account : undefined;
          const result = await shared.engine.execute({
            toolName: tool.name,
            rawArgs: args,
            accountId,
          });
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
          };
        } catch (err) {
          const mcpErr =
            err instanceof McpPlatformError
              ? err
              : new McpPlatformError('UPSTREAM_ERROR', err instanceof Error ? err.message : String(err));
          return {
            isError: true,
            content: [{ type: 'text' as const, text: JSON.stringify(mcpErr.toJSON(), null, 2) }],
          };
        }
      },
    );
  }

  return server;
}

export function createPlatform(options: CreatePlatformOptions): PlatformRuntime {
  const shared = createSharedPlatform(options);
  return { ...shared, server: buildMcpServer(shared) };
}

export async function registerApprovedDiscoveryTools(
  shared: SharedPlatform,
  config: AppConfig,
  fetchFn?: typeof fetch,
): Promise<number> {
  const manifest = await loadApprovedManifest(config.DISCOVERY_APPROVED_MANIFEST);
  for (const entry of manifest.entries) {
    shared.registry.registerDynamicTool(buildApprovedDiscoveryTool(entry, fetchFn));
  }
  return manifest.entries.length;
}
