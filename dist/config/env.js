import { z } from 'zod';
const BooleanStringSchema = z
    .enum(['true', 'false', '1', '0'])
    .transform((value) => value === 'true' || value === '1');
const CommaListSchema = z
    .string()
    .transform((raw) => raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0));
export const DEFAULT_ENABLED_MODULES = [
    'workspace:gmail',
    'workspace:drive',
    'workspace:docs',
    'workspace:sheets',
    'workspace:calendar',
    'workspace:slides',
    'workspace:tasks',
    'workspace:chat',
    'workspace:people',
    'workspace:forms',
    'workspace:keep',
    'workspace:meet',
    'workspace:script',
    'workspace:groups',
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
    'firebase:management',
    'firebase:firestore',
    'firebase:database',
    'firebase:auth',
    'firebase:remoteconfig',
    'firebase:messaging',
    'firebase:hosting',
    'firebase:rules',
    'firebase:appdistribution',
    'maps:platform',
    'media:youtube',
    'ai:gemini',
    'services:search',
    'services:translate',
    'services:books',
    'developer:knowledge',
    'discovery',
    'workflow:workspace',
    'workflow:cloud',
];
export const EnvConfigSchema = z.object({
    MCP_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    MCP_HTTP_BEARER_TOKEN: z.string().min(16, 'MCP_HTTP_BEARER_TOKEN must be at least 16 characters').optional(),
    ALLOW_UNAUTHENTICATED_LOOPBACK: BooleanStringSchema.default(false),
    MCP_ALLOWED_ORIGINS: CommaListSchema.default([]),
    MCP_MAX_BODY_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1_048_576),
    MCP_TOOL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
    READ_ONLY: BooleanStringSchema.default(true),
    REQUIRE_CONFIRMATION: BooleanStringSchema.default(true),
    ENABLED_MODULES: CommaListSchema.default([...DEFAULT_ENABLED_MODULES]),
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
export function loadConfig(env = process.env) {
    const cleaned = {};
    for (const [key, value] of Object.entries(env)) {
        if (value !== undefined && value !== '') {
            cleaned[key] = value;
        }
    }
    return EnvConfigSchema.parse(cleaned);
}
//# sourceMappingURL=env.js.map