/**
 * Verified Official Google-Managed Remote MCP Server Endpoints (Dec 2026).
 * Source: https://docs.cloud.google.com/mcp/supported-products
 * Note: Cloud Storage uses the non-standard `/storage/mcp` path.
 */
export const OFFICIAL_GOOGLE_MCP_ENDPOINTS = {
  // Google Cloud
  bigquery: 'https://bigquery.googleapis.com/mcp',
  cloudStorage: 'https://storage.googleapis.com/storage/mcp',
  cloudLogging: 'https://logging.googleapis.com/mcp',
  cloudMonitoring: 'https://monitoring.googleapis.com/mcp',
  cloudTrace: 'https://cloudtrace.googleapis.com/mcp',
  errorReporting: 'https://clouderrorreporting.googleapis.com/mcp',

  // Maps & Developer
  mapsTools: 'https://mapstools.googleapis.com/mcp',
  mapsCodeAssist: 'https://mapscodeassist.googleapis.com/mcp',
  developerKnowledge: 'https://developerknowledge.googleapis.com/mcp',

  // Google Workspace (/mcp/v1)
  gmail: 'https://gmailmcp.googleapis.com/mcp/v1',
  calendar: 'https://calendarmcp.googleapis.com/mcp/v1',
  chat: 'https://chatmcp.googleapis.com/mcp/v1',
  docs: 'https://docsmcp.googleapis.com/mcp/v1',
  drive: 'https://drivemcp.googleapis.com/mcp/v1',
  sheets: 'https://sheetsmcp.googleapis.com/mcp/v1',
  slides: 'https://slidesmcp.googleapis.com/mcp/v1',
  tasks: 'https://tasksmcp.googleapis.com/mcp/v1',
  people: 'https://people.googleapis.com/mcp/v1',
} as const;
