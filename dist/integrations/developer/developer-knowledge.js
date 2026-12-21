import { z } from 'zod';
import { OfficialGoogleMcpConnector } from '../mcp-proxy/remote-mcp-client.js';
import { OFFICIAL_GOOGLE_MCP_ENDPOINTS } from '../mcp-proxy/official-endpoints.js';
/**
 * Official Google Developer Knowledge remote MCP integration (Tier 1).
 * Endpoint: https://developerknowledge.googleapis.com/mcp
 * Tools exposed by Google: search_documents, get_documents, answer_query.
 */
export const developerKnowledgeModule = {
    id: 'developer:knowledge',
    category: 'developer',
    displayName: 'Google Developer Knowledge MCP',
    mode: 'official_mcp',
    requiredScopes: [],
    tools: [
        {
            name: 'google_developer_knowledge_search',
            service: 'developer_knowledge',
            title: 'Search Official Google Developer Docs',
            description: 'Search official Google developer documentation via the managed Developer Knowledge MCP server.',
            inputSchema: z.object({
                query: z.string().min(1).max(500),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const connector = new OfficialGoogleMcpConnector({
                    name: 'developer-knowledge',
                    endpointUrl: OFFICIAL_GOOGLE_MCP_ENDPOINTS.developerKnowledge,
                    getHeaders: async () => {
                        if (!ctx.apiKey) {
                            throw new Error('AUTH_REQUIRED: GOOGLE_API_KEY is required for Developer Knowledge MCP.');
                        }
                        return { 'X-Goog-Api-Key': ctx.apiKey };
                    },
                });
                return await connector.withClient(async (client) => {
                    return await client.callTool({
                        name: 'search_documents',
                        arguments: { query: input.query },
                    });
                });
            },
        },
        {
            name: 'google_developer_knowledge_get_documents',
            service: 'developer_knowledge',
            title: 'Get Official Google Docs Pages',
            description: 'Fetch specific developer documentation pages by URI via the managed Developer Knowledge MCP server.',
            inputSchema: z.object({
                uris: z.array(z.string().url()).min(1).max(10),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const connector = new OfficialGoogleMcpConnector({
                    name: 'developer-knowledge',
                    endpointUrl: OFFICIAL_GOOGLE_MCP_ENDPOINTS.developerKnowledge,
                    getHeaders: async () => {
                        if (!ctx.apiKey) {
                            throw new Error('AUTH_REQUIRED: GOOGLE_API_KEY is required for Developer Knowledge MCP.');
                        }
                        return { 'X-Goog-Api-Key': ctx.apiKey };
                    },
                });
                return await connector.withClient(async (client) => {
                    return await client.callTool({
                        name: 'get_documents',
                        arguments: { uris: input.uris },
                    });
                });
            },
        },
        {
            name: 'google_developer_knowledge_answer_query',
            service: 'developer_knowledge',
            title: 'Answer Query from Official Docs',
            description: 'Ask a question answered from official Google developer documentation via the managed Developer Knowledge MCP server.',
            inputSchema: z.object({
                query: z.string().min(1).max(500),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const connector = new OfficialGoogleMcpConnector({
                    name: 'developer-knowledge',
                    endpointUrl: OFFICIAL_GOOGLE_MCP_ENDPOINTS.developerKnowledge,
                    getHeaders: async () => {
                        if (!ctx.apiKey) {
                            throw new Error('AUTH_REQUIRED: GOOGLE_API_KEY is required for Developer Knowledge MCP.');
                        }
                        return { 'X-Goog-Api-Key': ctx.apiKey };
                    },
                });
                return await connector.withClient(async (client) => {
                    return await client.callTool({
                        name: 'answer_query',
                        arguments: { query: input.query },
                    });
                });
            },
        },
    ],
};
//# sourceMappingURL=developer-knowledge.js.map