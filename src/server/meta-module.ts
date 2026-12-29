import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import { SERVER_VERSION } from '../version.js';
import type { IntegrationModule, AnyToolDefinition } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { ToolRegistry } from '../registry/tool-registry.js';

/**
 * Progressive tool discovery (P1 / context-window scaling): instead of every
 * client having to absorb the full 300+ tool schemas in `tools/list`, agents
 * can search the catalogue compactly (`google_meta_search_tools`), pull the
 * exact input schema on demand (`google_meta_get_tool_schema`), and invoke
 * through the same policy-gated pipeline (`google_meta_invoke_tool`). With
 * `MCP_DEFERRED_TOOLS=true` only these meta tools are exposed over MCP, so
 * prompt-token cost stays flat while the full surface stays reachable.
 */

/** Tools whose results stream chunk-by-chunk (the only ones carrying `_stream` when called directly). */
export const STREAMING_TOOLS: ReadonlySet<string> = new Set([
  'google_gemini_generate_stream',
  'google_vertex_generate_content_stream',
]);

export interface FacadeTarget {
  tool: AnyToolDefinition;
  /** Sanitised target arguments (meta-parameters stripped from the nested record). */
  args: Record<string, unknown>;
  nestedStreamRequested: boolean;
  error?: undefined;
}
export interface FacadeTargetError {
  error: McpPlatformError;
}

/**
 * Single implementation of google_meta_invoke_tool target resolution (M-03).
 * Used by the MCP interception in create-server; the module handler below is
 * the direct-engine entry point used by tests and internal callers.
 *
 * Nested meta-parameters (_account/_confirm/_stream) are stripped from the
 * target arguments so they cannot bypass the facade's policy gates.
 */
export function resolveMetaFacadeTarget(
  registry: ToolRegistry,
  args: Record<string, unknown>,
): FacadeTarget | FacadeTargetError {
  const targetName = typeof args.tool === 'string' ? args.tool.trim() : '';
  if (!targetName) {
    return {
      error: new McpPlatformError(
        'INVALID_ARGUMENT',
        'google_meta_invoke_tool requires "tool" (the registered tool name to execute).',
      ),
    };
  }
  const target = registry.getTool(targetName);
  if (!target) {
    return { error: new McpPlatformError('NOT_FOUND', `Unknown or disabled tool: ${targetName}`) };
  }
  // Self-recursion guard: the facade must never invoke itself.
  if (target.name === 'google_meta_invoke_tool') {
    return {
      error: new McpPlatformError(
        'INVALID_ARGUMENT',
        'google_meta_invoke_tool cannot invoke itself; pass the target tool name directly.',
      ),
    };
  }
  const rawTargetArgs =
    args.args && typeof args.args === 'object' && !Array.isArray(args.args)
      ? (args.args as Record<string, unknown>)
      : {};
  const nestedStreamRequested = rawTargetArgs._stream === true;
  const sanitized: Record<string, unknown> = { ...rawTargetArgs };
  delete sanitized._account;
  delete sanitized._confirm;
  delete sanitized._stream;
  return { tool: target, args: sanitized, nestedStreamRequested };
}

export interface MetaModuleOptions {
  /** Lazily resolved engine for the invoke facade (avoids registration cycles). */
  getEngine?: () => ExecutionEngine;
}

function jsonSchemaOf(tool: AnyToolDefinition): unknown {
  try {
    return z.toJSONSchema(tool.inputSchema);
  } catch {
    return { type: 'object', note: 'schema not introspectable' };
  }
}

function compactToolView(tool: AnyToolDefinition) {
  return {
    name: tool.name,
    service: tool.service,
    title: tool.title,
    riskLevel: tool.riskLevel,
    description: tool.description.length > 220 ? `${tool.description.slice(0, 217)}...` : tool.description,
  };
}

export function createMetaModule(registry: ToolRegistry, options: MetaModuleOptions = {}): IntegrationModule {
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
            version: SERVER_VERSION,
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
          const modules = registry.listModules();
          return modules.map((mod) => ({
            id: mod.id,
            displayName: mod.displayName,
            category: mod.category,
            mode: mod.mode,
            // Tools actually registered for this module after tier / risk /
            // allowlist filtering (mod.tools.length would overstate it).
            toolCount: registry.getModuleToolCount(mod.id),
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
          const terms: string[] = input.query.toLowerCase().split(/\s+/).filter((term: string) => term.length > 0);
          const matches = registry
            .listTools()
            .filter((t) => {
              if (input.service && !t.service.includes(input.service)) return false;
              if (input.riskLevel && t.riskLevel !== input.riskLevel) return false;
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
            throw new McpPlatformError('NOT_FOUND', `Unknown or disabled tool: ${input.tool}`);
          }
          return {
            name: tool.name,
            service: tool.service,
            title: tool.title,
            description: tool.description,
            riskLevel: tool.riskLevel,
            requiredScopes: tool.requiredScopes,
            inputSchema: jsonSchemaOf(tool),
            /** How the meta-parameters ride on the call (top level, not inside the tool arguments). */
            metaParameters: {
              _account:
                'Optional Google account alias — pass at the top level of the tool call (or of google_meta_invoke_tool when invoking through the facade).',
              ...(tool.riskLevel !== 'read'
                ? {
                    _confirm:
                      'Explicit user confirmation for this mutating tool — pass _confirm: true at the top level of the call (required unless answering the elicitation form).',
                  }
                : {}),
              ...(STREAMING_TOOLS.has(tool.name)
                ? { _stream: 'Set _stream: true at the top level to receive generation chunks live.' }
                : {}),
            },
          };
        },
      },
      {
        name: 'google_meta_invoke_tool',
        service: 'meta',
        title: 'Invoke Tool by Name',
        description:
          'Execute any registered tool by name through the exact same policy-gated pipeline as a direct tools/call — the target tool\'s risk level, OAuth scopes, confirmation gates, cache semantics and audit logging all apply. In READ_ONLY postures only [read] targets are reachable. Primary vehicle for MCP_DEFERRED_TOOLS sessions. Pass _confirm/_account/_stream at this facade level, never inside the target arguments.',
        inputSchema: z.object({
          tool: z.string().min(1).describe('Exact registered tool name to execute.'),
          args: z.record(z.string(), z.unknown()).default({}).describe('Tool arguments (validated against the tool\'s schema).'),
          _confirm: z.boolean().optional().describe('Explicit confirmation when the target tool is destructive/external_send (same as _confirm on a direct call).'),
          _stream: z.boolean().optional().describe('Stream chunks live when the target tool supports _stream.'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const engine = options.getEngine?.();
          if (!engine) {
            throw new McpPlatformError('POLICY_DENIED', 'The invoke facade is not wired to an execution engine in this deployment.');
          }
          // Self-recursion guard: the facade invoking itself would recurse
          // indefinitely through the engine pipeline.
          if (input.tool === 'google_meta_invoke_tool') {
            throw new McpPlatformError('INVALID_ARGUMENT', 'google_meta_invoke_tool cannot invoke itself; pass the target tool name directly.');
          }
          // Confirmation flows through: when the caller re-invokes with
          // _confirm: true (or answers the elicitation form), ctx.confirmed
          // reaches the target tool's policy gate.
          const rawArgs = { ...input.args };
          // Meta-parameters must ride on the facade call itself — a nested
          // _confirm/_account inside the target arguments must never bypass
          // the confirmation or account gates.
          delete rawArgs._account;
          delete rawArgs._confirm;
          delete rawArgs._stream;
          const result = await engine.execute({
            toolName: input.tool,
            rawArgs,
            accountId: ctx.accountId,
            confirmed: ctx.confirmed,
            notifyProgress: ctx.notifyProgress,
            notifyStreamChunk: ctx.notifyStreamChunk,
            abortSignal: ctx.abortSignal,
          });
          // Return the target's full normalised envelope (service, tool,
          // untrustedContent, pagination) instead of only its data, so the
          // untrusted-content tagging of the executed target survives.
          return result;
        },
      },
    ],
  };
}
