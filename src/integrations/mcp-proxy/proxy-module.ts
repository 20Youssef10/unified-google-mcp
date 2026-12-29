import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { mintAccessToken } from '../../auth/access-token.js';
import type { GoogleAuthClient, IntegrationModule } from '../types.js';
import { OfficialGoogleMcpConnector } from './remote-mcp-client.js';
import {
  OFFICIAL_GOOGLE_MCP_ENDPOINTS,
  PROXYABLE_CLOUD_ENDPOINTS,
  REGIONAL_GOOGLE_MCP_ENDPOINTS,
  resolveRegionalMcpEndpoint,
} from './official-endpoints.js';

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';

/** Default OAuth scope per endpoint family (Workspace product servers need their product scope). */
const ENDPOINT_DEFAULT_SCOPES: Partial<Record<keyof typeof OFFICIAL_GOOGLE_MCP_ENDPOINTS, string[]>> = {
  gmail: ['https://www.googleapis.com/auth/gmail.readonly'],
  calendar: ['https://www.googleapis.com/auth/calendar.readonly'],
  chat: ['https://www.googleapis.com/auth/chat.messages.readonly'],
  docs: ['https://www.googleapis.com/auth/documents.readonly'],
  drive: ['https://www.googleapis.com/auth/drive.readonly'],
  sheets: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  slides: ['https://www.googleapis.com/auth/presentations.readonly'],
  tasks: ['https://www.googleapis.com/auth/tasks.readonly'],
  people: ['https://www.googleapis.com/auth/userinfo.profile'],
  // Universal Search spans five Workspace products; fixed read-only scopes (SEC-005).
  workspace: [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/chat.spaces.readonly',
    'https://www.googleapis.com/auth/contacts.readonly',
  ],
  // Regional CX Agent Studio uses its product scope rather than cloud-platform.
  cxAgentStudio: ['https://www.googleapis.com/auth/ces'],
};

/** Endpoints that authenticate with an API key instead of OAuth. */
const API_KEY_ENDPOINTS = new Set<string>(['mapsTools', 'mapsCodeAssist', 'developerKnowledge']);

const PROXY_SERVER_KEYS = [
  ...PROXYABLE_CLOUD_ENDPOINTS.map((e) => e.key),
  ...Object.keys(ENDPOINT_DEFAULT_SCOPES),
  ...Object.keys(REGIONAL_GOOGLE_MCP_ENDPOINTS),
  'agentRegistry',
  'apiKeys',
  'cloudBilling',
  'mapsTools',
  'mapsCodeAssist',
  'developerKnowledge',
] as string[];

const ServerKeySchema = z.enum(PROXY_SERVER_KEYS as unknown as [string, ...string[]]);

/**
 * Resolve a global endpoint URL, or an allowlisted regional endpoint when a
 * region is supplied. Regional-only services (Dataflow, Composer, Chronicle,
 * Secure Source Manager) require a region; global-only services reject one.
 */
function endpointFor(key: string, region?: string): string {
  const regional = REGIONAL_GOOGLE_MCP_ENDPOINTS[key];
  if (region) {
    if (!regional) {
      throw new McpPlatformError('INVALID_ARGUMENT', `Official MCP endpoint "${key}" does not support regional endpoints.`);
    }
    return resolveRegionalMcpEndpoint(key, region);
  }
  const endpoints = OFFICIAL_GOOGLE_MCP_ENDPOINTS as Record<string, string>;
  const url = endpoints[key];
  if (url) return url;
  if (regional) {
    throw new McpPlatformError(
      'INVALID_ARGUMENT',
      `Official MCP endpoint "${key}" is regional-only; pass region (e.g. "us-central1" or "us").`,
    );
  }
  throw new McpPlatformError('INVALID_ARGUMENT', `Unknown official MCP endpoint key "${key}".`);
}

async function buildHeaders(
  key: string,
  ctx: { apiKey?: string; getAuthClient: (scopes: readonly string[]) => Promise<GoogleAuthClient> },
  readOnly = false,
): Promise<Record<string, string>> {
  if (API_KEY_ENDPOINTS.has(key)) {
    if (!ctx.apiKey) {
      throw new McpPlatformError('AUTH_REQUIRED', `Endpoint "${key}" requires GOOGLE_API_KEY.`);
    }
    return { 'X-Goog-Api-Key': ctx.apiKey };
  }
  // Fixed per-endpoint scope — callers cannot escalate (SEC-005).
  // H-13: a read-labelled operation must not mint a project-wide write token.
  const requiredScopes =
    ENDPOINT_DEFAULT_SCOPES[key as keyof typeof OFFICIAL_GOOGLE_MCP_ENDPOINTS] ??
    [readOnly ? CLOUD_PLATFORM_RO : CLOUD_PLATFORM];
  const client = await ctx.getAuthClient(requiredScopes);
  // GoogleAuth.getAccessToken() resolves to the bare token string; OAuth2Client
  // resolves to { token } — both shapes are accepted by the shared helper
  // (H-01: one implementation for every direct-REST adapter).
  const tokenValue = await mintAccessToken(client, 'Failed to obtain an OAuth access token for the proxy call.');
  return { Authorization: `Bearer ${tokenValue}` };
}

/**
 * v0.4.0 Generic bridge to Google's official remote MCP servers: 9 Workspace
 * GA product servers plus the Cloud product endpoints (BigQuery, Storage,
 * Run, Compute, AlloyDB, Trace, Error Reporting, Firestore, Bigtable, Cloud
 * SQL, Monitoring, Logging, ...) that are catalogued but not individually
 * proxied elsewhere in this codebase. Tool discovery and invocation pass
 * through the Streamable HTTP transport with request-scoped auth headers.
 *
 * google_proxy_call_tool is classified external_send (not write): the
 * upstream tool set includes destructive operations and external messaging,
 * so REQUIRE_CONFIRMATION gates it and READ_ONLY blocks it. OAuth scopes are
 * NOT caller-selectable — each endpoint family uses its fixed least-privilege
 * scope (see ENDPOINT_DEFAULT_SCOPES) to prevent scope escalation.
 */
export function createProxyModule(): IntegrationModule {
  return {
    id: 'developer:proxy',
    category: 'developer',
    displayName: 'Official Google Remote MCP Proxy (Workspace GA + Cloud products)',
    mode: 'official_mcp',
    requiredScopes: [],
    tools: [
      {
        name: 'google_proxy_list_servers',
        service: 'mcp_proxy',
        title: 'List Official Google MCP Servers',
        description: 'List the catalogue of Google-managed remote MCP servers this platform can bridge to, including allowlisted regional endpoint templates.',
        inputSchema: z.object({}),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler() {
          return {
            servers: Object.entries(OFFICIAL_GOOGLE_MCP_ENDPOINTS).map(([key, url]) => ({
              key,
              url,
              auth: API_KEY_ENDPOINTS.has(key) ? 'api-key' : 'oauth2',
            })),
            regionalServers: Object.values(REGIONAL_GOOGLE_MCP_ENDPOINTS).map((spec) => ({
              key: spec.key,
              label: spec.label,
              template: spec.template,
              allowedLocations: spec.allowedLocations,
              auth: spec.auth,
              ...(spec.toolset ? { toolset: spec.toolset } : {}),
              ...(spec.note ? { note: spec.note } : {}),
            })),
          };
        },
      },
      {
        name: 'google_proxy_list_tools',
        service: 'mcp_proxy',
        title: 'List Tools on an Official MCP Server',
        description: 'Connect to one official Google remote MCP server and list the tools it exposes (connection uses the endpoint\'s fixed default OAuth scope). Pass region for allowlisted regional Cloud endpoints (e.g. Cloud SQL, AlloyDB, Agent Registry, Vertex AI toolsets, CX Agent Studio us/eu).',
        inputSchema: z.object({
          server: ServerKeySchema,
          region: z.string().min(1).max(32).optional().describe('Optional GCP region or multi-region (us/eu) for allowlisted regional endpoints.'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = input.server;
          const connector = new OfficialGoogleMcpConnector({
            name: key,
            endpointUrl: endpointFor(key, input.region),
            getHeaders: () => buildHeaders(key, ctx, true),
          });
          return await connector.withClient(async (client) => {
            const result = await client.listTools();
            return {
              server: key,
              toolCount: result.tools?.length ?? 0,
              tools: (result.tools ?? []).map((t) => ({
                name: t.name,
                title: t.title,
                description: t.description?.slice(0, 400),
              })),
            };
          }, ctx.abortSignal);
        },
      },
      {
        name: 'google_proxy_call_tool',
        service: 'mcp_proxy',
        title: 'Call a Tool on an Official MCP Server',
        description:
          'Invoke one tool on a Google-managed remote MCP server, passing arguments straight through. Upstream tools may read, write, delete or send external messages — the connection therefore requires explicit confirmation (_confirm: true) like other external_send tools, and is blocked in READ_ONLY mode. The connection uses the endpoint\'s fixed default OAuth scope (no caller-selectable scopes). Pass region for allowlisted regional Cloud endpoints.',
        inputSchema: z.object({
          server: ServerKeySchema,
          region: z.string().min(1).max(32).optional().describe('Optional GCP region or multi-region (us/eu) for allowlisted regional endpoints.'),
          tool: z.string().min(1).max(200).describe('Upstream tool name from google_proxy_list_tools.'),
          arguments: z.record(z.string(), z.unknown()).default({}).describe('JSON arguments for the upstream tool.'),
        }),
        requiredScopes: [],
        riskLevel: 'external_send',
        tier: 'extended',
        async handler(input, ctx) {
          const key = input.server;
          const connector = new OfficialGoogleMcpConnector({
            name: key,
            endpointUrl: endpointFor(key, input.region),
            getHeaders: () => buildHeaders(key, ctx),
          });
          return await connector.withClient(async (client) => {
            const result = await client.callTool({
              name: input.tool,
              arguments: input.arguments as Record<string, unknown>,
            });
            if (result.isError === true) {
              const text = Array.isArray(result.content)
                ? result.content
                    .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text?: unknown }).text ?? '') : ''))
                    .join(' ')
                    .slice(0, 500)
                : '';
              throw new McpPlatformError('UPSTREAM_ERROR', `Upstream tool "${input.tool}" returned an error${text ? `: ${text}` : '.'}`, {
                details: { server: key, tool: input.tool, content: result.content ?? [], structuredContent: result.structuredContent },
              });
            }
            return {
              server: key,
              tool: input.tool,
              content: result.content ?? [],
              structuredContent: result.structuredContent,
            };
          }, ctx.abortSignal);
        },
      },
    ],
  };
}
