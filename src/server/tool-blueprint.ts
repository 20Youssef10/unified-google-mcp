import { z } from 'zod';
import type { AnyToolDefinition } from '../integrations/types.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
import { STREAMING_TOOLS } from './meta-module.js';

/**
 * Verbs that make a mutating call idempotent: repeating it leaves the system
 * in the same state (update / set / delete / archive / cancel / ...).
 * `create`, `insert`, `add`, `send`, `upload`, `generate`, `submit`, `start`,
 * `run`, `execute` and friends are deliberately absent — they are not
 * idempotent and must not be hinted as such.
 */
const IDEMPOTENT_WRITE_VERBS: ReadonlySet<string> = new Set([
  'update', 'set', 'put', 'patch', 'move', 'rename', 'archive', 'unarchive', 'trash', 'restore',
  'rsvp', 'mark', 'unmark', 'label', 'star', 'unstar', 'resolve', 'unresolve', 'close', 'reopen',
  'enable', 'disable', 'suspend', 'unsuspend', 'revoke', 'delete', 'remove', 'clear', 'empty',
  'stop', 'end', 'cancel', 'publish', 'unpublish', 'expire', 'purge', 'replace', 'reset',
  'format', 'scale', 'modify', 'respond',
]);

function isIdempotentTool(tool: { name: string; riskLevel: string }): boolean {
  if (tool.riskLevel === 'read') return true;
  const tokens = tool.name.split('_').slice(1); // skip the leading "google"
  return tokens.some((token) => IDEMPOTENT_WRITE_VERBS.has(token));
}

/** Meta tools that make outbound network calls to Google. */
const META_OPEN_WORLD: ReadonlySet<string> = new Set([
  'google_meta_discover_apis',
  'google_meta_inspect_api',
  'google_meta_invoke_tool',
]);

/**
 * S-07 / C-13: the invoke facade can reach every write/destructive tool, so
 * its annotations are statically conservative; meta tools that call Google
 * are open-world.
 */
function toolAnnotations(tool: { name: string; title: string; riskLevel: string; service: string; readOnlyHint?: boolean }) {
  if (tool.name === 'google_meta_invoke_tool') {
    return {
      title: tool.title,
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    };
  }
  const readOnly = tool.readOnlyHint ?? tool.riskLevel === 'read';
  return {
    title: tool.title,
    readOnlyHint: readOnly,
    destructiveHint: !readOnly && (tool.riskLevel === 'destructive' || tool.riskLevel === 'external_send'),
    idempotentHint: readOnly || isIdempotentTool(tool),
    openWorldHint: tool.service !== 'meta' || META_OPEN_WORLD.has(tool.name),
  };
}

/**
 * Declared output contract shared by every tool: the normalised result
 * envelope (`ok/service/tool/data`, pagination, task handles, cache hits) or
 * the normalised error object. Declaring it lets MCP clients validate and
 * type-check structured responses up front (2026-07-28 outputSchema).
 */
const TOOL_OUTPUT_SCHEMA = z
  .object({
    ok: z.boolean(),
    service: z.string().optional(),
    tool: z.string().optional(),
    data: z.unknown().optional(),
    code: z.string().optional(),
    message: z.string().optional(),
    retryable: z.boolean().optional(),
    details: z.unknown().optional(),
    untrustedContent: z.boolean().optional(),
    pagination: z.object({ nextPageToken: z.string().optional(), hasMore: z.boolean() }).optional(),
    task: z.unknown().optional(),
    cache: z.object({ hit: z.boolean(), ttlMs: z.number().optional(), scope: z.string().optional() }).optional(),
  })
  .passthrough();

export { TOOL_OUTPUT_SCHEMA };

/**
 * P2-1: wrapped input schemas and annotations are deterministic per tool
 * definition, so they are computed once and reused across the per-request
 * McpServer builds of the HTTP transport.
 */
const wrappedSchemaCache = new WeakMap<AnyToolDefinition, unknown>();
const annotationsCache = new WeakMap<AnyToolDefinition, ReturnType<typeof toolAnnotations>>();

function wrappedSchemaFor(tool: AnyToolDefinition): unknown {
  const cached = wrappedSchemaCache.get(tool);
  if (cached !== undefined) return cached;
  const wrapped =
    tool.inputSchema instanceof z.ZodObject
      ? tool.inputSchema.extend({
          _account: z.string().optional().describe('Google account alias (defaults to "default" or the HTTP bearer account).'),
          ...(tool.riskLevel !== 'read'
            ? {
                _confirm: z
                  .boolean()
                  .optional()
                  .describe('Explicit confirmation for destructive/external_send/confirm-gated tools (alternative to elicitation).'),
              }
            : {}),
          ...(STREAMING_TOOLS.has(tool.name)
            ? {
                _stream: z
                  .boolean()
                  .optional()
                  .describe('Stream each generation chunk live (legacy notifications/message + google/tool_chunk notifications).'),
              }
            : {}),
        })
      : tool.inputSchema;
  wrappedSchemaCache.set(tool, wrapped);
  return wrapped;
}

interface ToolBlueprint {
  tool: AnyToolDefinition;
  wrappedSchema: unknown;
  description: string;
  annotations: ReturnType<typeof toolAnnotations>;
}

interface RegistryBlueprint {
  version: number;
  full: readonly ToolBlueprint[];
  deferred: readonly ToolBlueprint[];
}

/**
 * P2-1: precompute the sorted tool list, wrapped input schemas, descriptions
 * and annotations ONCE per registry revision. Per-request HTTP builds reuse
 * this blueprint instead of sorting 706 tools and extending Zod schemas on
 * every request.
 */
const blueprintCache = new WeakMap<ToolRegistry, RegistryBlueprint>();

function blueprintFor(registry: ToolRegistry): RegistryBlueprint {
  const cached = blueprintCache.get(registry);
  if (cached && cached.version === registry.version) return cached;
  const entries: ToolBlueprint[] = [];
  for (const tool of registry.listTools()) {
    let annotations = annotationsCache.get(tool);
    if (annotations === undefined) {
      annotations = toolAnnotations(tool);
      annotationsCache.set(tool, annotations);
    }
    entries.push({
      tool,
      wrappedSchema: wrappedSchemaFor(tool),
      description: `[${tool.riskLevel}] ${tool.description}`,
      annotations,
    });
  }
  const blueprint: RegistryBlueprint = {
    version: registry.version,
    full: entries,
    deferred: entries.filter((e) => e.tool.service === 'meta'),
  };
  blueprintCache.set(registry, blueprint);
  return blueprint;
}

export { blueprintFor };
export type { ToolBlueprint, RegistryBlueprint };
