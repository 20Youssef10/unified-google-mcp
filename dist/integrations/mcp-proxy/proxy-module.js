import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { OfficialGoogleMcpConnector } from './remote-mcp-client.js';
import { OFFICIAL_GOOGLE_MCP_ENDPOINTS, PROXYABLE_CLOUD_ENDPOINTS } from './official-endpoints.js';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
/** Default OAuth scope per endpoint family (Workspace product servers need their product scope). */
const ENDPOINT_DEFAULT_SCOPES = {
    gmail: ['https://www.googleapis.com/auth/gmail.readonly'],
    calendar: ['https://www.googleapis.com/auth/calendar.readonly'],
    chat: ['https://www.googleapis.com/auth/chat.messages.readonly'],
    docs: ['https://www.googleapis.com/auth/documents.readonly'],
    drive: ['https://www.googleapis.com/auth/drive.readonly'],
    sheets: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    slides: ['https://www.googleapis.com/auth/presentations.readonly'],
    tasks: ['https://www.googleapis.com/auth/tasks.readonly'],
    people: ['https://www.googleapis.com/auth/userinfo.profile'],
};
/** Endpoints that authenticate with an API key instead of OAuth. */
const API_KEY_ENDPOINTS = new Set(['mapsTools', 'mapsCodeAssist', 'developerKnowledge']);
const PROXY_SERVER_KEYS = [
    ...PROXYABLE_CLOUD_ENDPOINTS.map((e) => e.key),
    ...Object.keys(ENDPOINT_DEFAULT_SCOPES),
    'agentRegistry',
    'apiKeys',
    'cloudBilling',
    'mapsTools',
    'mapsCodeAssist',
    'developerKnowledge',
];
const ServerKeySchema = z.enum(PROXY_SERVER_KEYS);
function endpointFor(key) {
    const endpoints = OFFICIAL_GOOGLE_MCP_ENDPOINTS;
    const url = endpoints[key];
    if (!url) {
        throw new McpPlatformError('INVALID_ARGUMENT', `Unknown official MCP endpoint key "${key}".`);
    }
    return url;
}
async function buildHeaders(key, scopes, ctx) {
    if (API_KEY_ENDPOINTS.has(key)) {
        if (!ctx.apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', `Endpoint "${key}" requires GOOGLE_API_KEY.`);
        }
        return { 'X-Goog-Api-Key': ctx.apiKey };
    }
    const requiredScopes = scopes?.length ? scopes : ENDPOINT_DEFAULT_SCOPES[key] ?? [CLOUD_PLATFORM];
    const client = await ctx.getAuthClient(requiredScopes);
    const token = await client.getAccessToken?.();
    if (!token?.token) {
        throw new McpPlatformError('AUTH_REQUIRED', 'Failed to obtain an OAuth access token for the proxy call.');
    }
    return { Authorization: `Bearer ${token.token}` };
}
/**
 * v0.4.0 Generic bridge to Google's official remote MCP servers: 9 Workspace
 * GA product servers plus the Cloud product endpoints (BigQuery, Storage,
 * Run, Compute, AlloyDB, Trace, Error Reporting, Firestore, Bigtable, Cloud
 * SQL, Monitoring, Logging, ...) that are catalogued but not individually
 * proxied elsewhere in this codebase. Tool discovery and invocation pass
 * through the Streamable HTTP transport with request-scoped auth headers.
 */
export function createProxyModule(fetchFn) {
    void fetchFn;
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
                description: 'List the catalogue of Google-managed remote MCP servers this platform can bridge to.',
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
                    };
                },
            },
            {
                name: 'google_proxy_list_tools',
                service: 'mcp_proxy',
                title: 'List Tools on an Official MCP Server',
                description: 'Connect to one official Google remote MCP server and list the tools it exposes.',
                inputSchema: z.object({
                    server: ServerKeySchema,
                    scopes: z.array(z.string().url()).max(12).optional().describe('Override OAuth scopes for the connection (default depends on the endpoint).'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const key = input.server;
                    const connector = new OfficialGoogleMcpConnector({
                        name: key,
                        endpointUrl: endpointFor(key),
                        getHeaders: () => buildHeaders(key, input.scopes, ctx),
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
                    });
                },
            },
            {
                name: 'google_proxy_call_tool',
                service: 'mcp_proxy',
                title: 'Call a Tool on an Official MCP Server',
                description: 'Invoke one tool on a Google-managed remote MCP server, passing arguments straight through. Upstream tools may perform read or write operations — upstream-side safeguards apply.',
                inputSchema: z.object({
                    server: ServerKeySchema,
                    tool: z.string().min(1).max(200).describe('Upstream tool name from google_proxy_list_tools.'),
                    arguments: z.record(z.string(), z.unknown()).default({}).describe('JSON arguments for the upstream tool.'),
                    scopes: z.array(z.string().url()).max(12).optional(),
                }),
                requiredScopes: [],
                riskLevel: 'write',
                tier: 'extended',
                async handler(input, ctx) {
                    const key = input.server;
                    const connector = new OfficialGoogleMcpConnector({
                        name: key,
                        endpointUrl: endpointFor(key),
                        getHeaders: () => buildHeaders(key, input.scopes, ctx),
                    });
                    return await connector.withClient(async (client) => {
                        const result = await client.callTool({
                            name: input.tool,
                            arguments: input.arguments,
                        });
                        return {
                            server: key,
                            tool: input.tool,
                            isError: result.isError === true,
                            content: result.content ?? [],
                            structuredContent: result.structuredContent,
                        };
                    });
                },
            },
        ],
    };
}
//# sourceMappingURL=proxy-module.js.map