import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpPlatformError } from '../../engine/errors.js';
import { SERVER_VERSION } from '../../version.js';

export interface OfficialMcpConnectorOptions {
  name: string;
  endpointUrl: string;
  getHeaders: () => Promise<Record<string, string>>;
}

/**
 * Tier 1 Hybrid Connector: proxies an official Google-managed remote MCP server
 * (e.g., BigQuery at https://bigquery.googleapis.com/mcp) over Streamable HTTP.
 */
export class OfficialGoogleMcpConnector {
  private readonly name: string;
  private readonly endpointUrl: string;
  private readonly getHeaders: () => Promise<Record<string, string>>;

  constructor(options: OfficialMcpConnectorOptions) {
    const parsed = new URL(options.endpointUrl);
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.googleapis.com')) {
      throw new McpPlatformError(
        'POLICY_DENIED',
        `Official Google MCP endpoint must use https://*.googleapis.com (got ${options.endpointUrl})`,
      );
    }
    this.name = options.name;
    this.endpointUrl = options.endpointUrl;
    this.getHeaders = options.getHeaders;
  }

  async withClient<T>(fn: (client: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const headers = await this.getHeaders();
    const transport = new StreamableHTTPClientTransport(new URL(this.endpointUrl), {
      requestInit: { headers, ...(signal ? { signal } : {}) },
    });
    const client = new Client({
      name: `unified-google-ecosystem-mcp-proxy-${this.name}`,
      version: SERVER_VERSION,
    });
    // M-13: closing the transport on abort stops the underlying HTTP request
    // and MCP session instead of leaking a socket until natural timeout.
    const onAbort = (): void => {
      void transport.close().catch(() => undefined);
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      await client.connect(transport);
      return await fn(client);
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    }
  }
}
