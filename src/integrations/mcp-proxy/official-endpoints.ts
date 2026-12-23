/**
 * Verified Official Google-Managed Remote MCP Server Endpoints (Dec 2026).
 * Sources:
 *   - https://developers.google.com/workspace/guides/configure-mcp-servers (Workspace GA 2026-11-24)
 *   - https://docs.cloud.google.com/mcp/supported-products (Google Cloud products)
 *   - https://developers.google.com/maps/ai/maps-experience-agent-tools/reference/mcp
 * Notes:
 *   - Workspace product servers mount at /mcp/v1 (form-elicitation) or /mcp/v1self.
 *   - People API serves MCP directly on people.googleapis.com/mcp/v1.
 *   - Cloud Storage uses the non-standard /storage/mcp path.
 */
export const OFFICIAL_GOOGLE_MCP_ENDPOINTS = {
  // Google Workspace (GA 2026-11-24; path /mcp/v1 or /mcp/v1self)
  gmail: 'https://gmailmcp.googleapis.com/mcp/v1',
  calendar: 'https://calendarmcp.googleapis.com/mcp/v1',
  chat: 'https://chatmcp.googleapis.com/mcp/v1',
  docs: 'https://docsmcp.googleapis.com/mcp/v1',
  drive: 'https://drivemcp.googleapis.com/mcp/v1',
  sheets: 'https://sheetsmcp.googleapis.com/mcp/v1',
  slides: 'https://slidesmcp.googleapis.com/mcp/v1',
  tasks: 'https://tasksmcp.googleapis.com/mcp/v1',
  people: 'https://people.googleapis.com/mcp/v1',
  // Developer Preview: cross-service Workspace Universal Search (P0 #2).
  workspace: 'https://workspacemcp.googleapis.com/mcp/v1',

  // Google Cloud (docs.cloud.google.com/mcp/supported-products)
  agentRegistry: 'https://agentregistry.googleapis.com/mcp',
  alloydb: 'https://alloydb.googleapis.com/mcp',
  apiKeys: 'https://apikeys.googleapis.com/mcp',
  bigquery: 'https://bigquery.googleapis.com/mcp',
  bigtable: 'https://bigtableadmin.googleapis.com/mcp',
  cloudBilling: 'https://cloudbilling.googleapis.com/mcp',
  cloudLogging: 'https://logging.googleapis.com/mcp',
  cloudMonitoring: 'https://monitoring.googleapis.com/mcp',
  cloudRun: 'https://run.googleapis.com/mcp',
  cloudSql: 'https://sqladmin.googleapis.com/mcp',
  cloudStorage: 'https://storage.googleapis.com/storage/mcp',
  cloudTrace: 'https://cloudtrace.googleapis.com/mcp',
  compute: 'https://compute.googleapis.com/mcp',
  errorReporting: 'https://clouderrorreporting.googleapis.com/mcp',
  firestore: 'https://firestore.googleapis.com/mcp',

  // Maps & Developer
  mapsTools: 'https://mapstools.googleapis.com/mcp',
  mapsCodeAssist: 'https://mapscodeassist.googleapis.com/mcp',
  developerKnowledge: 'https://developerknowledge.googleapis.com/mcp',
} as const;

export type OfficialGoogleMcpEndpointKey = keyof typeof OFFICIAL_GOOGLE_MCP_ENDPOINTS;

/** Cloud MCP endpoints usable through this server's proxy connector (googleapis.com hosts only). */
export const PROXYABLE_CLOUD_ENDPOINTS: ReadonlyArray<{ key: OfficialGoogleMcpEndpointKey; label: string }> = [
  { key: 'agentRegistry', label: 'Agent Registry' },
  { key: 'alloydb', label: 'AlloyDB' },
  { key: 'apiKeys', label: 'API Keys' },
  { key: 'bigquery', label: 'BigQuery' },
  { key: 'bigtable', label: 'Bigtable' },
  { key: 'cloudBilling', label: 'Cloud Billing' },
  { key: 'cloudLogging', label: 'Cloud Logging' },
  { key: 'cloudMonitoring', label: 'Cloud Monitoring' },
  { key: 'cloudRun', label: 'Cloud Run' },
  { key: 'cloudSql', label: 'Cloud SQL' },
  { key: 'cloudStorage', label: 'Cloud Storage' },
  { key: 'cloudTrace', label: 'Cloud Trace' },
  { key: 'compute', label: 'Compute Engine' },
  { key: 'errorReporting', label: 'Error Reporting' },
  { key: 'firestore', label: 'Firestore' },
];
