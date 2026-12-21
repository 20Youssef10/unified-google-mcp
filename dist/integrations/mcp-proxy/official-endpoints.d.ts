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
export declare const OFFICIAL_GOOGLE_MCP_ENDPOINTS: {
    readonly gmail: 'https://gmailmcp.googleapis.com/mcp/v1';
    readonly calendar: 'https://calendarmcp.googleapis.com/mcp/v1';
    readonly chat: 'https://chatmcp.googleapis.com/mcp/v1';
    readonly docs: 'https://docsmcp.googleapis.com/mcp/v1';
    readonly drive: 'https://drivemcp.googleapis.com/mcp/v1';
    readonly sheets: 'https://sheetsmcp.googleapis.com/mcp/v1';
    readonly slides: 'https://slidesmcp.googleapis.com/mcp/v1';
    readonly tasks: 'https://tasksmcp.googleapis.com/mcp/v1';
    readonly people: 'https://people.googleapis.com/mcp/v1';
    readonly agentRegistry: 'https://agentregistry.googleapis.com/mcp';
    readonly alloydb: 'https://alloydb.googleapis.com/mcp';
    readonly apiKeys: 'https://apikeys.googleapis.com/mcp';
    readonly bigquery: 'https://bigquery.googleapis.com/mcp';
    readonly bigtable: 'https://bigtableadmin.googleapis.com/mcp';
    readonly cloudBilling: 'https://cloudbilling.googleapis.com/mcp';
    readonly cloudLogging: 'https://logging.googleapis.com/mcp';
    readonly cloudMonitoring: 'https://monitoring.googleapis.com/mcp';
    readonly cloudRun: 'https://run.googleapis.com/mcp';
    readonly cloudSql: 'https://sqladmin.googleapis.com/mcp';
    readonly cloudStorage: 'https://storage.googleapis.com/storage/mcp';
    readonly cloudTrace: 'https://cloudtrace.googleapis.com/mcp';
    readonly compute: 'https://compute.googleapis.com/mcp';
    readonly errorReporting: 'https://clouderrorreporting.googleapis.com/mcp';
    readonly firestore: 'https://firestore.googleapis.com/mcp';
    readonly mapsTools: 'https://mapstools.googleapis.com/mcp';
    readonly mapsCodeAssist: 'https://mapscodeassist.googleapis.com/mcp';
    readonly developerKnowledge: 'https://developerknowledge.googleapis.com/mcp';
    readonly geminiDocs: 'https://gemini-api-docs-mcp.dev';
};
export type OfficialGoogleMcpEndpointKey = keyof typeof OFFICIAL_GOOGLE_MCP_ENDPOINTS;
/** Cloud MCP endpoints usable through this server's proxy connector (googleapis.com hosts only). */
export declare const PROXYABLE_CLOUD_ENDPOINTS: ReadonlyArray<{
    key: OfficialGoogleMcpEndpointKey;
    label: string;
}>;
