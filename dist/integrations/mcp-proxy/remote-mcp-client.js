import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpPlatformError } from '../../engine/errors.js';
/**
 * Tier 1 Hybrid Connector: proxies an official Google-managed remote MCP server
 * (e.g., BigQuery at https://bigquery.googleapis.com/mcp) over Streamable HTTP.
 */
export class OfficialGoogleMcpConnector {
    name;
    endpointUrl;
    getHeaders;
    constructor(options) {
        const parsed = new URL(options.endpointUrl);
        if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.googleapis.com')) {
            throw new McpPlatformError('POLICY_DENIED', `Official Google MCP endpoint must use https://*.googleapis.com (got ${options.endpointUrl})`);
        }
        this.name = options.name;
        this.endpointUrl = options.endpointUrl;
        this.getHeaders = options.getHeaders;
    }
    async withClient(fn) {
        const headers = await this.getHeaders();
        const transport = new StreamableHTTPClientTransport(new URL(this.endpointUrl), {
            requestInit: { headers },
        });
        const client = new Client({
            name: `unified-google-ecosystem-mcp-proxy-${this.name}`,
            version: '0.1.0',
        });
        try {
            await client.connect(transport);
            return await fn(client);
        }
        finally {
            await client.close().catch(() => undefined);
            await transport.close().catch(() => undefined);
        }
    }
}
//# sourceMappingURL=remote-mcp-client.js.map