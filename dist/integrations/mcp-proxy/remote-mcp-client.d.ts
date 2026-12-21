import { Client } from '@modelcontextprotocol/client';
export interface OfficialMcpConnectorOptions {
    name: string;
    endpointUrl: string;
    getHeaders: () => Promise<Record<string, string>>;
}
/**
 * Tier 1 Hybrid Connector: proxies an official Google-managed remote MCP server
 * (e.g., BigQuery at https://bigquery.googleapis.com/mcp) over Streamable HTTP.
 */
export declare class OfficialGoogleMcpConnector {
    private readonly name;
    private readonly endpointUrl;
    private readonly getHeaders;
    constructor(options: OfficialMcpConnectorOptions);
    withClient<T>(fn: (client: Client) => Promise<T>): Promise<T>;
}
