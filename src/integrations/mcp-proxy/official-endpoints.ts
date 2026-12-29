import { McpPlatformError } from '../../engine/errors.js';
/**
 * Verified Official Google-Managed Remote MCP Server Endpoints (Dec 2026).
 * Sources:
 *   - https://developers.google.com/workspace/guides/configure-mcp-servers (Workspace GA 2026-11-24)
 *   - https://docs.cloud.google.com/mcp/supported-products (Google Cloud + Google MCP servers)
 *   - https://developers.google.com/maps/ai/maps-experience-agent-tools/reference/mcp
 * Notes:
 *   - Workspace product servers mount at /mcp/v1 (form-elicitation) or /mcp/v1self.
 *   - People API serves MCP directly on people.googleapis.com/mcp/v1.
 *   - Cloud Storage uses the non-standard /storage/mcp path.
 *   - Regional templated endpoints (*.REGION.rep.googleapis.com) are not enumerated;
 *     only globally resolvable https://*.googleapis.com endpoints are proxied here.
 */
export const OFFICIAL_GOOGLE_MCP_ENDPOINTS = {
  agentRegistry: 'https://agentregistry.googleapis.com/mcp',
  alloydb: 'https://alloydb.googleapis.com/mcp',
  androidmanagement: 'https://androidmanagement.googleapis.com/mcp',
  apiKeys: 'https://apikeys.googleapis.com/mcp',
  apihub: 'https://apihub.googleapis.com/mcp',
  appoptimize: 'https://appoptimize.googleapis.com/mcp',
  apptopology: 'https://apptopology.googleapis.com/mcp',
  auditmanager: 'https://auditmanager.googleapis.com/mcp',
  backupdr: 'https://backupdr.googleapis.com/mcp',
  bigquery: 'https://bigquery.googleapis.com/mcp',
  bigquerydatatransfer: 'https://bigquerydatatransfer.googleapis.com/mcp',
  bigquerymigration: 'https://bigquerymigration.googleapis.com/mcp',
  bigtable: 'https://bigtableadmin.googleapis.com/mcp',
  calendar: 'https://calendarmcp.googleapis.com/mcp/v1',
  capacityplanner: 'https://capacityplanner.googleapis.com/mcp',
  chat: 'https://chatmcp.googleapis.com/mcp/v1',
  cloudBilling: 'https://cloudbilling.googleapis.com/mcp',
  cloudLogging: 'https://logging.googleapis.com/mcp',
  cloudMonitoring: 'https://monitoring.googleapis.com/mcp',
  cloudRun: 'https://run.googleapis.com/mcp',
  cloudSql: 'https://sqladmin.googleapis.com/mcp',
  cloudStorage: 'https://storage.googleapis.com/storage/mcp',
  cloudTrace: 'https://cloudtrace.googleapis.com/mcp',
  cloudasset: 'https://cloudasset.googleapis.com/mcp',
  cloudcli: 'https://cloudcli.googleapis.com/mcp',
  cloudlocationfinder: 'https://cloudlocationfinder.googleapis.com/mcp',
  cloudproductregistry: 'https://cloudproductregistry.googleapis.com/mcp',
  cloudquotas: 'https://cloudquotas.googleapis.com/mcp',
  cloudresourcemanager: 'https://cloudresourcemanager.googleapis.com/mcp',
  cloudsupport: 'https://cloudsupport.googleapis.com/mcp',
  compute: 'https://compute.googleapis.com/mcp',
  cxAgentStudio: 'https://ces.us.rep.googleapis.com/mcp',
  databasecenter: 'https://databasecenter.googleapis.com/mcp',
  databaseinsights: 'https://databaseinsights.googleapis.com/mcp',
  dataform: 'https://dataform.googleapis.com/mcp',
  datalineage: 'https://datalineage.googleapis.com/mcp',
  datamigration: 'https://datamigration.googleapis.com/mcp',
  dataplex: 'https://dataplex.googleapis.com/mcp',
  dataproc: 'https://dataproc.googleapis.com/mcp',
  datastream: 'https://datastream.googleapis.com/mcp',
  design: 'https://design.googleapis.com/mcp',
  developerKnowledge: 'https://developerknowledge.googleapis.com/mcp',
  developerconnect: 'https://developerconnect.googleapis.com/mcp',
  discoveryengine: 'https://discoveryengine.googleapis.com/mcp',
  docs: 'https://docsmcp.googleapis.com/mcp/v1',
  drive: 'https://drivemcp.googleapis.com/mcp/v1',
  errorReporting: 'https://clouderrorreporting.googleapis.com/mcp',
  filestore: 'https://file.googleapis.com/mcp',
  firebasedataconnect: 'https://firebasedataconnect.googleapis.com/mcp',
  firestore: 'https://firestore.googleapis.com/mcp',
  geminicloudassist: 'https://geminicloudassist.googleapis.com/mcp',
  gke: 'https://container.googleapis.com/mcp',
  gmail: 'https://gmailmcp.googleapis.com/mcp/v1',
  healthdevelopers: 'https://healthdevelopers.googleapis.com/mcp',
  home: 'https://home.googleapis.com/mcp',
  homedevelopers: 'https://homedevelopers.googleapis.com/mcp',
  iam: 'https://iam.googleapis.com/mcp',
  knowledgeCatalogDataProducts: 'https://dataplex.googleapis.com/mcp/data-products',
  maintenance: 'https://maintenance.googleapis.com/mcp',
  managedkafka: 'https://managedkafka.googleapis.com/mcp',
  mapsCodeAssist: 'https://mapscodeassist.googleapis.com/mcp',
  mapsTools: 'https://mapstools.googleapis.com/mcp',
  memorystore: 'https://memorystore.googleapis.com/mcp',
  netapp: 'https://netapp.googleapis.com/mcp',
  networkmanagement: 'https://networkmanagement.googleapis.com/mcp',
  oracledatabase: 'https://oracledatabase.googleapis.com/mcp',
  orgpolicy: 'https://orgpolicy.googleapis.com/mcp',
  paydeveloper: 'https://paydeveloper.googleapis.com/mcp',
  people: 'https://people.googleapis.com/mcp/v1',
  policyassist: 'https://policyassist.googleapis.com/mcp',
  policytroubleshooter: 'https://policytroubleshooter.googleapis.com/mcp',
  pubsub: 'https://pubsub.googleapis.com/mcp',
  recommender: 'https://recommender.googleapis.com/mcp',
  redis: 'https://redis.googleapis.com/mcp',
  saasservicemgmt: 'https://saasservicemgmt.googleapis.com/mcp',
  securityCommandCenterInvestigate: 'https://securitycenter.googleapis.com/mcp/investigate',
  securityCommandCenterManagement: 'https://securitycentermanagement.googleapis.com/mcp/manage-services',
  serviceMetadata: 'https://cloud.googleapis.com/mcp',
  servicehealth: 'https://servicehealth.googleapis.com/mcp',
  sheets: 'https://sheetsmcp.googleapis.com/mcp/v1',
  slides: 'https://slidesmcp.googleapis.com/mcp/v1',
  spanner: 'https://spanner.googleapis.com/mcp',
  stitch: 'https://stitch.googleapis.com/mcp',
  tasks: 'https://tasksmcp.googleapis.com/mcp/v1',
  vectorsearch: 'https://vectorsearch.googleapis.com/mcp',
  vertexEndpoints: 'https://aiplatform.googleapis.com/mcp/endpoints',
  vertexEvaluation: 'https://aiplatform.googleapis.com/mcp/evaluation',
  vertexGenerate: 'https://aiplatform.googleapis.com/mcp/generate',
  vertexModels: 'https://aiplatform.googleapis.com/mcp/models',
  vertexNotebook: 'https://aiplatform.googleapis.com/mcp/notebook',
  vertexPredict: 'https://aiplatform.googleapis.com/mcp/predict',
  vertexPrompts: 'https://aiplatform.googleapis.com/mcp/prompts',
  vertexRetrieval: 'https://aiplatform.googleapis.com/mcp/retrieval',
  vertexTuning: 'https://aiplatform.googleapis.com/mcp/tuning',
  workspace: 'https://workspacemcp.googleapis.com/mcp/v1',
} as const;

export type OfficialGoogleMcpEndpointKey = keyof typeof OFFICIAL_GOOGLE_MCP_ENDPOINTS;

/** Cloud/Google MCP endpoints usable through this server's proxy connector (googleapis.com hosts only). */
export const PROXYABLE_CLOUD_ENDPOINTS: ReadonlyArray<{ key: OfficialGoogleMcpEndpointKey; label: string }> = [
  { key: 'agentRegistry', label: 'Agent Registry' },
  { key: 'alloydb', label: 'AlloyDB' },
  { key: 'androidmanagement', label: 'Android Management' },
  { key: 'apiKeys', label: 'API Keys' },
  { key: 'apihub', label: 'Apigee API Hub' },
  { key: 'appoptimize', label: 'App Optimize' },
  { key: 'apptopology', label: 'App Topology' },
  { key: 'auditmanager', label: 'Audit Manager' },
  { key: 'backupdr', label: 'Backup and DR' },
  { key: 'bigquery', label: 'BigQuery' },
  { key: 'bigquerydatatransfer', label: 'BigQuery Data Transfer' },
  { key: 'bigquerymigration', label: 'BigQuery Migration' },
  { key: 'bigtable', label: 'Bigtable' },
  { key: 'capacityplanner', label: 'Capacity Planner' },
  { key: 'cloudBilling', label: 'Cloud Billing' },
  { key: 'cloudLogging', label: 'Cloud Logging' },
  { key: 'cloudMonitoring', label: 'Cloud Monitoring' },
  { key: 'cloudRun', label: 'Cloud Run' },
  { key: 'cloudSql', label: 'Cloud SQL' },
  { key: 'cloudStorage', label: 'Cloud Storage' },
  { key: 'cloudTrace', label: 'Cloud Trace' },
  { key: 'cloudasset', label: 'Cloud Asset Inventory' },
  { key: 'cloudcli', label: 'Google Cloud CLI' },
  { key: 'cloudlocationfinder', label: 'Cloud Location Finder' },
  { key: 'cloudproductregistry', label: 'Cloud Product Registry' },
  { key: 'cloudquotas', label: 'Cloud Quotas' },
  { key: 'cloudresourcemanager', label: 'Resource Manager' },
  { key: 'cloudsupport', label: 'Cloud Support' },
  { key: 'compute', label: 'Compute Engine' },
  { key: 'cxAgentStudio', label: 'CX Agent Studio' },
  { key: 'databasecenter', label: 'Database Center' },
  { key: 'databaseinsights', label: 'Database Insights' },
  { key: 'dataform', label: 'Dataform' },
  { key: 'datalineage', label: 'Data Lineage' },
  { key: 'datamigration', label: 'Database Migration Service' },
  { key: 'dataplex', label: 'Dataplex' },
  { key: 'dataproc', label: 'Managed Service for Apache Spark' },
  { key: 'datastream', label: 'Datastream' },
  { key: 'design', label: 'Design MCP' },
  { key: 'developerconnect', label: 'Developer Connect' },
  { key: 'discoveryengine', label: 'Agent Search (Discovery Engine)' },
  { key: 'errorReporting', label: 'Error Reporting' },
  { key: 'filestore', label: 'Filestore' },
  { key: 'firebasedataconnect', label: 'Firebasedataconnect' },
  { key: 'firestore', label: 'Firestore' },
  { key: 'geminicloudassist', label: 'Gemini Cloud Assist' },
  { key: 'gke', label: 'GKE' },
  { key: 'healthdevelopers', label: 'Google Health Developer' },
  { key: 'home', label: 'Google Home' },
  { key: 'homedevelopers', label: 'Google Home Developer' },
  { key: 'iam', label: 'IAM' },
  { key: 'knowledgeCatalogDataProducts', label: 'Knowledge Catalog Data Products' },
  { key: 'maintenance', label: 'Cloud Maintenance' },
  { key: 'managedkafka', label: 'Managed Service for Apache Kafka' },
  { key: 'memorystore', label: 'Memorystore for Valkey' },
  { key: 'netapp', label: 'NetApp Volumes' },
  { key: 'networkmanagement', label: 'Network Intelligence Center' },
  { key: 'oracledatabase', label: 'Oracle Database@Google Cloud' },
  { key: 'orgpolicy', label: 'Organization Policy' },
  { key: 'paydeveloper', label: 'Google Pay & Wallet Developer' },
  { key: 'policyassist', label: 'Policy Assist' },
  { key: 'policytroubleshooter', label: 'Policy Troubleshooter' },
  { key: 'pubsub', label: 'Pub/Sub' },
  { key: 'recommender', label: 'Recommender' },
  { key: 'redis', label: 'Memorystore for Redis' },
  { key: 'saasservicemgmt', label: 'App Lifecycle Manager' },
  { key: 'securityCommandCenterInvestigate', label: 'Security Command Center Investigate' },
  { key: 'securityCommandCenterManagement', label: 'Security Command Center Management' },
  { key: 'serviceMetadata', label: 'Service Metadata' },
  { key: 'servicehealth', label: 'Personalized Service Health' },
  { key: 'spanner', label: 'Spanner' },
  { key: 'stitch', label: 'Stitch' },
  { key: 'vectorsearch', label: 'Agent Retrieval (Vector Search)' },
  { key: 'vertexEndpoints', label: 'Vertex AI Endpoints' },
  { key: 'vertexEvaluation', label: 'Vertex AI Evaluation' },
  { key: 'vertexGenerate', label: 'Vertex AI Generate' },
  { key: 'vertexModels', label: 'Vertex AI Models' },
  { key: 'vertexNotebook', label: 'Vertex AI Notebooks' },
  { key: 'vertexPredict', label: 'Vertex AI Predict' },
  { key: 'vertexPrompts', label: 'Vertex AI Prompts' },
  { key: 'vertexRetrieval', label: 'Vertex AI Retrieval' },
  { key: 'vertexTuning', label: 'Vertex AI Tuning' },
];

/**
 * Regional Google Cloud MCP endpoint templates (verified against
 * https://docs.cloud.google.com/mcp/supported-products, Dec 2026).
 *
 * Most regional servers use `https://<host>.<location>.rep.googleapis.com/mcp`
 * where `location` is a single region (e.g. us-central1) or a supported
 * multi-region (us/eu). Vertex/Gemini Enterprise Agent Platform also exposes
 * single-region hyphen hosts (`<location>-aiplatform.googleapis.com`); each
 * toolset has its own path suffix. Model Armor is a REST/gRPC screening API,
 * not an MCP server, so it is intentionally absent here.
 */
export interface RegionalGoogleMcpEndpoint {
  key: string;
  label: string;
  /** Host template; `{location}` is validated before substitution. */
  template: string;
  /** Allowed locations: explicit allowlist or a pattern class. */
  allowedLocations: readonly string[] | 'region' | 'region-or-multi';
  /** For Vertex toolsets: path suffix already embedded in template. */
  toolset?: string;
  auth: 'oauth2';
  /** Scope guidance (least privilege first). */
  scopes: { read: string[]; write: string[] };
  note?: string;
}

const MULTI_REGIONS = ['us', 'eu'] as const;
const CLOUD_PLATFORM_SCOPES = {
  read: ['https://www.googleapis.com/auth/cloud-platform.read-only'],
  write: ['https://www.googleapis.com/auth/cloud-platform'],
};

export const REGIONAL_GOOGLE_MCP_ENDPOINTS: Record<string, RegionalGoogleMcpEndpoint> = {
  agentRegistry: {
    key: 'agentRegistry',
    label: 'Agent Registry (regional)',
    template: 'https://agentregistry.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region-or-multi',
    auth: 'oauth2',
    scopes: CLOUD_PLATFORM_SCOPES,
  },
  alloydb: {
    key: 'alloydb',
    label: 'AlloyDB (regional)',
    template: 'https://alloydb.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region',
    auth: 'oauth2',
    scopes: CLOUD_PLATFORM_SCOPES,
  },
  apihub: {
    key: 'apihub',
    label: 'Apigee API hub (regional)',
    template: 'https://apihub.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region',
    auth: 'oauth2',
    scopes: {
      read: ['https://www.googleapis.com/auth/apihub.readonly'],
      write: ['https://www.googleapis.com/auth/apihub.readwrite'],
    },
  },
  auditmanager: {
    key: 'auditmanager',
    label: 'Audit Manager (regional)',
    template: 'https://auditmanager.{location}.rep.googleapis.com/mcp',
    allowedLocations: ['us-central1', 'europe-west1'],
    auth: 'oauth2',
    scopes: {
      read: ['https://www.googleapis.com/auth/cloud-auditmanager'],
      write: ['https://www.googleapis.com/auth/cloud-auditmanager'],
    },
  },
  cxAgentStudio: {
    key: 'cxAgentStudio',
    label: 'CX Agent Studio (multi-region)',
    template: 'https://ces.{location}.rep.googleapis.com/mcp',
    allowedLocations: ['us', 'eu'],
    auth: 'oauth2',
    scopes: { read: ['https://www.googleapis.com/auth/ces'], write: ['https://www.googleapis.com/auth/ces'] },
  },
  cloudSql: {
    key: 'cloudSql',
    label: 'Cloud SQL (regional)',
    template: 'https://sqladmin.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region',
    auth: 'oauth2',
    scopes: {
      read: ['https://www.googleapis.com/auth/cloudsql.readonly'],
      write: ['https://www.googleapis.com/auth/cloud-platform'],
    },
  },
  dataflow: {
    key: 'dataflow',
    label: 'Dataflow (regional)',
    template: 'https://dataflow.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region',
    auth: 'oauth2',
    scopes: CLOUD_PLATFORM_SCOPES,
    note: 'Regional-only MCP server.',
  },
  composer: {
    key: 'composer',
    label: 'Managed Service for Apache Airflow / Composer (regional)',
    template: 'https://composer.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region',
    auth: 'oauth2',
    scopes: {
      read: ['https://www.googleapis.com/auth/cloudcomposer.readonly'],
      write: ['https://www.googleapis.com/auth/cloudcomposer'],
    },
    note: 'Regional-only MCP server.',
  },
  chronicle: {
    key: 'chronicle',
    label: 'Google Security Operations (regional)',
    template: 'https://chronicle.{location}.rep.googleapis.com/mcp',
    allowedLocations: 'region-or-multi',
    auth: 'oauth2',
    scopes: { read: ['https://www.googleapis.com/auth/chronicle'], write: ['https://www.googleapis.com/auth/chronicle'] },
    note: 'Regional-only MCP server (multi-region us or regional locations).',
  },
  securesourcemanager: {
    key: 'securesourcemanager',
    label: 'Secure Source Manager (regional)',
    template: 'https://securesourcemanager.{location}.rep.googleapis.com/mcp',
    allowedLocations: ['us-central1', 'europe-west4'],
    auth: 'oauth2',
    scopes: CLOUD_PLATFORM_SCOPES,
    note: 'MCP supported only in us-central1 and europe-west4.',
  },
};

const VERTEX_TOOLSETS: ReadonlyArray<{ key: string; toolset: string }> = [
  { key: 'vertexEndpoints', toolset: 'endpoints' },
  { key: 'vertexEvaluation', toolset: 'evaluation' },
  { key: 'vertexGenerate', toolset: 'generate' },
  { key: 'vertexModels', toolset: 'models' },
  { key: 'vertexNotebook', toolset: 'notebook' },
  { key: 'vertexPredict', toolset: 'predict' },
  { key: 'vertexPrompts', toolset: 'prompts' },
  { key: 'vertexRetrieval', toolset: 'retrieval' },
  { key: 'vertexTuning', toolset: 'tuning' },
];

for (const { key, toolset } of VERTEX_TOOLSETS) {
  REGIONAL_GOOGLE_MCP_ENDPOINTS[key] = {
    key,
    label: `Vertex AI / Agent Platform ${toolset} (regional)`,
    // Multi-region us/eu use the rep host; single regions use the hyphen host.
    template: 'https://aiplatform.{location}.rep.googleapis.com/mcp/' + toolset,
    allowedLocations: 'region-or-multi',
    toolset,
    auth: 'oauth2',
    scopes: {
      read: ['https://www.googleapis.com/auth/cloud-platform.read-only'],
      write: ['https://www.googleapis.com/auth/cloud-platform'],
    },
    note: 'Single regions resolve to https://<location>-aiplatform.googleapis.com/mcp/<toolset>; multi-regions us/eu use the rep host.',
  };
}

function isValidLocationPattern(location: string): boolean {
  // Single GCP region (e.g. us-central1, europe-west4, australia-southeast2).
  return /^[a-z]{2,}(?:-[a-z]+)+[0-9]+$/.test(location);
}

export function isAllowedRegionalLocation(spec: RegionalGoogleMcpEndpoint, location: string): boolean {
  if (Array.isArray(spec.allowedLocations)) return spec.allowedLocations.includes(location);
  if (spec.allowedLocations === 'region') return isValidLocationPattern(location);
  return MULTI_REGIONS.includes(location as (typeof MULTI_REGIONS)[number]) || isValidLocationPattern(location);
}

/**
 * Resolve an allowlisted regional Google Cloud MCP endpoint. Throws
 * INVALID_ARGUMENT for unknown services, disallowed/malformed locations, or
 * non-googleapis.com results.
 */
export function resolveRegionalMcpEndpoint(service: string, location: string): string {
  const spec = REGIONAL_GOOGLE_MCP_ENDPOINTS[service];
  if (!spec) {
    throw new McpPlatformError('INVALID_ARGUMENT', `Unknown regional Google MCP service "${service}".`);
  }
  if (!location || location.length > 32 || !isAllowedRegionalLocation(spec, location)) {
    throw new McpPlatformError(
      'INVALID_ARGUMENT',
      `Location "${location}" is not supported for regional MCP service "${service}".`,
    );
  }
  let urlString: string;
  if (spec.key.startsWith('vertex') && !MULTI_REGIONS.includes(location as (typeof MULTI_REGIONS)[number])) {
    urlString = `https://${location}-aiplatform.googleapis.com/mcp/${spec.toolset ?? ''}`;
  } else {
    urlString = spec.template.replace('{location}', location);
  }
  const parsed = new URL(urlString);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.googleapis.com') || parsed.username || parsed.password) {
    throw new McpPlatformError('POLICY_DENIED', `Regional MCP endpoint failed origin validation (${urlString}).`);
  }
  return parsed.toString();
}
