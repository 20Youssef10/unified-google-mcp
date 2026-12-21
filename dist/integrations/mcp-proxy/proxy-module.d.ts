import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 Generic bridge to Google's official remote MCP servers: 9 Workspace
 * GA product servers plus the Cloud product endpoints (BigQuery, Storage,
 * Run, Compute, AlloyDB, Trace, Error Reporting, Firestore, Bigtable, Cloud
 * SQL, Monitoring, Logging, ...) that are catalogued but not individually
 * proxied elsewhere in this codebase. Tool discovery and invocation pass
 * through the Streamable HTTP transport with request-scoped auth headers.
 */
export declare function createProxyModule(fetchFn?: typeof fetch): IntegrationModule;
