import { z } from 'zod';

/** Upper bound for MCP_READ_CACHE_TTL_MS — the Workspace external-agent 30-day data-retention clamp (matching ResponseCache.WORKSPACE_DATA_MAX_AGE_MS). */
const WORKSPACE_CACHE_TTL_CEILING_MS = 30 * 24 * 60 * 60 * 1000;

const BooleanStringSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const CommaListSchema = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

export const DEFAULT_ENABLED_MODULES = [
  'workspace:gmail',
  'workspace:gmail-management',
  'workspace:gmail-complete',
  'workspace:events',
  'workspace:admin-identity',
  'workspace:completeness',
  'workspace:premium-suite',
  'workspace:drive',
  'workspace:drive-management',
  'workspace:docs',
  'workspace:sheets',
  'workspace:calendar',
  'workspace:docs-sheets-slides-management',
  'workspace:slides',
  'workspace:tasks',
  'workspace:extras',
  'workspace:chat',
  'workspace:people',
  'workspace:forms',
  'workspace:keep',
  'workspace:meet',
  'workspace:script',
  'workspace:groups',
  'workspace:admin',
  'workspace:classroom',
  'cloud:storage',
  'cloud:bigquery',
  'cloud:logging',
  'cloud:platform',
  'cloud:functions',
  'cloud:scheduler',
  'cloud:tasks',
  'cloud:kms',
  'cloud:gke',
  'cloud:artifactregistry',
  'cloud:build',
  'cloud:dns',
  'cloud:spanner',
  'cloud:bigtable',
  'cloud:vertex',
  'cloud:vertex-jobs',
  'cloud:documentai',
  'cloud:trace',
  'cloud:ops',
  'cloud:write-paths',
  'cloud:security-posture',
  'cloud:ai',
  'cloud:classic-ai-extras',
  'ai:breadth',
  'cloud:ops-extras',
  'cloud:ops-extras-v2',
  'firebase:management',
  'firebase:firestore',
  'firebase:database',
  'firebase:auth',
  'firebase:lifecycle',
  'firebase:remoteconfig',
  'firebase:messaging',
  'firebase:hosting',
  'firebase:rules',
  'firebase:appdistribution',
  'firebase:extras',
  'maps:platform',
  'maps:environment',
  'maps:breadth',
  'media:youtube',
  'media:youtube-management',
  'ai:gemini',
  'ai:gemini-extras',
  'services:search',
  'services:translate-glossaries',
  'analytics:ga4',
  'services:analytics-breadth',
  'developer:knowledge',
  'developer:proxy',
  'platforms:google',
  'discovery',
  'workflow:workspace',
  'workflow:workspace-search',
  'workflow:cloud',
] as const;

const TokenMapSchema = z.string().min(1).transform((raw) => {
  const map = new Map<string, string>();
  for (const item of raw.split(',')) {
    const entry = item.trim();
    if (!entry) continue;
    const sep = entry.lastIndexOf(':');
    if (sep <= 0 || sep === entry.length - 1) {
      throw new Error(
        'MCP_HTTP_BEARER_TOKENS entries must look like "alias:token" (comma-separated).',
      );
    }
    const alias = entry.slice(0, sep).trim();
    const token = entry.slice(sep + 1).trim();
    if (alias.length === 0 || token.length < 16) {
      throw new Error(`Bearer token for alias "${alias}" must be at least 16 characters.`);
    }
    if (map.has(alias)) {
      throw new Error(`Duplicate alias "${alias}" in MCP_HTTP_BEARER_TOKENS.`);
    }
    map.set(alias, token);
  }
  return map;
});

export const EnvConfigSchema = z.object({
  MCP_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  MCP_HTTP_BEARER_TOKEN: z.string().min(16, 'MCP_HTTP_BEARER_TOKEN must be at least 16 characters').optional(),
  /** Multi-user bearer tokens: "alias1:token1,alias2:token2" — each alias binds requests to that stored Google account. */
  MCP_HTTP_BEARER_TOKENS: TokenMapSchema.optional(),
  /** Public URL of this HTTP deployment, advertised in OAuth 2.1 protected-resource metadata. */
  MCP_HTTP_PUBLIC_URL: z.string().url().optional(),
  /** Optional human-readable documentation URL advertised in RFC 9728 resource metadata and RFC 8414 AS metadata. */
  MCP_HTTP_DOCUMENTATION_URL: z.string().url().optional(),
  /** Optional authorization server issuer URL advertised for OAuth 2.1 clients. */
  MCP_HTTP_OAUTH_ISSUER: z.string().url().optional(),
  /** Enable the built-in OAuth 2.1 authorization server (RFC 8414 metadata, RFC 7591/7592 dynamic client registration, authorization-code + PKCE flow relayed to Google, token + revocation endpoints). */
  MCP_HTTP_OAUTH_SERVER_ENABLED: BooleanStringSchema.default(false),
  /** Access-token lifetime for tokens issued by the built-in authorization server. */
  MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
  /**
   * Optional path for persisting authorization-server state (registered clients,
   * pending codes, issued tokens) — AES-256-GCM encrypted under
   * GOOGLE_MCP_MASTER_KEY so OAuth sessions survive restarts of a single
   * instance (not safe to share across replicas — use a shared OAuthStateStore
   * backend for that).
   */
  MCP_HTTP_OAUTH_STATE_PATH: z.string().min(1).optional(),
  /**
   * OAuth state backend: `file` (MCP_HTTP_OAUTH_STATE_PATH), `upstash`
   * (UPSTASH_REDIS_REST_URL/TOKEN) or `firestore` (ADC + project env below).
   * When unset, a configured state path implies `file`; otherwise in-memory.
   */
  MCP_HTTP_OAUTH_STATE_BACKEND: z.enum(['file', 'upstash', 'firestore']).optional(),
  /** Firestore REST OAuth state settings (MCP_HTTP_OAUTH_STATE_BACKEND=firestore). */
  MCP_HTTP_OAUTH_FIRESTORE_PROJECT: z.string().min(1).optional(),
  MCP_HTTP_OAUTH_FIRESTORE_DATABASE: z.string().min(1).default('(default)'),
  MCP_HTTP_OAUTH_FIRESTORE_COLLECTION: z.string().min(1).default('unified-google-mcp'),
  MCP_HTTP_OAUTH_FIRESTORE_DOCUMENT: z.string().min(1).default('oauth-as-state'),
  /** Google scope preset requested during the relayed Google authorization (validated against SCOPE_PRESETS at startup). */
  MCP_HTTP_OAUTH_GOOGLE_PRESET: z.string().default('everything-ro'),
  /** Optional comma-separated Google scope list that overrides MCP_HTTP_OAUTH_GOOGLE_PRESET. */
  MCP_HTTP_OAUTH_GOOGLE_SCOPES: CommaListSchema.optional(),
  /**
   * Trusted software-publisher JWKS (inline JSON, e.g. {"keys":[...]}) for
   * verifying CIMD software_statement signatures. Client-supplied jwks
   * documents are never trusted; when unset, signed software statements are
   * rejected and clients onboard with unsigned metadata documents.
   */
  MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS: z.string().min(8).optional(),
  /** S-05: require a signed software statement for CIMD onboarding and reject unsigned DCR. */
  MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS: BooleanStringSchema.default(false),
  /** S-05: optional comma-separated redirect host allowlist for client registration. */
  MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS: CommaListSchema.optional(),
  ALLOW_UNAUTHENTICATED_LOOPBACK: BooleanStringSchema.default(false),
  MCP_ALLOWED_ORIGINS: CommaListSchema.default([]),
  MCP_MAX_BODY_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1_048_576),
  MCP_TOOL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
  /** P3 #18: per-tool policy JSON path (hot-reloaded; fail-closed on invalid content). */
  MCP_POLICY_FILE: z.string().min(1).optional(),
  /** P3 #18: dry-run mode — mutating tools return a plan instead of executing. */
  MCP_DRY_RUN: BooleanStringSchema.default(false),
  /** P3 #18: JSONL audit sink path (best-effort append). */
  MCP_AUDIT_SINK_PATH: z.string().min(1).optional(),
  /** P3 #18: circuit breaker threshold (0 = disabled) and cooldown. */
  MCP_CIRCUIT_BREAKER_FAILURES: z.coerce.number().int().min(0).max(1000).default(0),
  MCP_CIRCUIT_BREAKER_COOLDOWN_MS: z.coerce.number().int().min(1000).max(600_000).default(30_000),
  /** P3 #18: idempotency-key replay window for mutating tools. */
  MCP_IDEMPOTENCY_TTL_MS: z.coerce.number().int().min(1000).max(86_400_000).default(300_000),
  /** P3 #18: expose Prometheus /metrics (requires auth like /mcp). */
  MCP_METRICS_ENABLED: BooleanStringSchema.default(false),
  /** P3 #18: optional OTLP HTTP JSON metrics endpoint (periodic push). */
  MCP_OTLP_ENDPOINT: z.string().url().optional(),
  /** Per-client request budget (requests per minute) on the HTTP transport. 0 disables rate limiting. */
  MCP_RATE_LIMIT_RPM: z.coerce.number().int().min(0).max(100_000).default(0),
  /** Rate-limit backend: in-memory (default) or shared Upstash Redis REST. */
  MCP_RATE_LIMIT_BACKEND: z.enum(['memory', 'upstash']).default('memory'),
  /** Upstash Redis REST credentials for shared rate limiting and/or OAuth state. */
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
  /**
   * Trusted reverse-proxy hops in front of this server (MED-003). When > 0,
   * X-Forwarded-For is parsed that many hops from the right to derive the
   * client IP for rate-limit buckets (Nginx / Cloud Run / load balancers —
   * without it every proxied client shares the proxy IP's single bucket).
   * Default 0 never trusts the header (spoofed XFF cannot mint buckets).
   */
  MCP_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  /** In-memory response cache TTL for [read] tools, scoped per authenticated account (not shared across accounts). 0 disables caching; entries never outlive the 30-day Workspace clamp. */
  MCP_READ_CACHE_TTL_MS: z.coerce.number().int().min(0).max(WORKSPACE_CACHE_TTL_CEILING_MS).default(0),
  /** Maximum cached responses retained for [read] tools. */
  MCP_READ_CACHE_MAX_ENTRIES: z.coerce.number().int().min(1).max(10_000).default(128),
  /** Enable the official Google remote MCP proxy module (google_proxy_* tools). */
  MCP_PROXY_ENABLED: BooleanStringSchema.default(true),
  /**
   * P1 #6 opt-ins: Secret Manager write/access and IAM service-account key
   * creation are high-blast-radius; off by default (metadata-only posture).
   */
  MCP_CLOUD_SECRET_WRITE: BooleanStringSchema.default(false),
  MCP_CLOUD_IAM_KEY_WRITE: BooleanStringSchema.default(false),
  /** P1 #8 opt-in: Crashlytics v1alpha tools (alpha API) default off. */
  MCP_FIREBASE_CRASHLYTICS_ALPHA: BooleanStringSchema.default(false),
  /**
   * Progressive tool discovery: expose only the meta discovery surface over MCP
   * (google_meta_search_tools / google_meta_get_tool_schema / google_meta_invoke_tool
   * / tasks). Cuts the tools/list schema footprint from hundreds of tools to a
   * handful while keeping the full surface reachable through the invoke facade.
   */
  MCP_DEFERRED_TOOLS: BooleanStringSchema.default(false),

  READ_ONLY: BooleanStringSchema.default(true),
  REQUIRE_CONFIRMATION: BooleanStringSchema.default(true),
  ENABLED_MODULES: CommaListSchema.default([...DEFAULT_ENABLED_MODULES]),
  /** Optional per-tool allowlist (comma-separated tool names). When set, only these tools register. */
  ENABLED_TOOLS: CommaListSchema.optional(),

  GOOGLE_MCP_MASTER_KEY: z.string().min(16, 'GOOGLE_MCP_MASTER_KEY must be at least 16 characters').optional(),
  GOOGLE_MCP_TOKEN_STORE_PATH: z.string().min(1).default('./.data/tokens.enc.json'),

  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().url().default('http://127.0.0.1:0/callback'),

  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  /** Dedicated Gemini key; falls back to GOOGLE_API_KEY when absent. */
  GOOGLE_GEMINI_API_KEY: z.string().optional(),
  /** Programmable Search Engine id (cx) for the google_customsearch tool. */
  GOOGLE_CSE_CX: z.string().optional(),
  GOOGLE_CSE_KEY: z.string().optional(),

  DISCOVERY_CACHE_DIR: z.string().min(1).default('./.data/discovery-cache'),
  DISCOVERY_APPROVED_MANIFEST: z.string().min(1).default('./config/discovery-approved.json'),
});

export type AppConfig = z.infer<typeof EnvConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cleaned: Record<string, string> = {};
  // L-09: allow explicit empty strings to clear comma-list settings.
  const clearableListKeys = new Set([
    'MCP_ALLOWED_ORIGINS',
    'MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS',
    'MCP_HTTP_OAUTH_GOOGLE_SCOPES',
    'ENABLED_TOOLS',
  ]);
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && (value !== '' || clearableListKeys.has(key))) {
      cleaned[key] = value;
    }
  }
  // P0-8: HTTP deployments default to a conservative rate limit instead of 0
  // (disabled). An explicit MCP_RATE_LIMIT_RPM still wins.
  if (cleaned.MCP_TRANSPORT === 'http' && cleaned.MCP_RATE_LIMIT_RPM === undefined) {
    cleaned.MCP_RATE_LIMIT_RPM = '120';
  }
  return EnvConfigSchema.parse(cleaned);
}
