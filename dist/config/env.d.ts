import { z } from 'zod';
export declare const DEFAULT_ENABLED_MODULES: readonly ['workspace:gmail', 'workspace:gmail-management', 'workspace:drive', 'workspace:drive-management', 'workspace:docs', 'workspace:sheets', 'workspace:calendar', 'workspace:docs-sheets-slides-management', 'workspace:slides', 'workspace:tasks', 'workspace:extras', 'workspace:chat', 'workspace:people', 'workspace:forms', 'workspace:keep', 'workspace:meet', 'workspace:script', 'workspace:groups', 'workspace:admin', 'workspace:classroom', 'cloud:storage', 'cloud:bigquery', 'cloud:logging', 'cloud:platform', 'cloud:functions', 'cloud:scheduler', 'cloud:tasks', 'cloud:kms', 'cloud:gke', 'cloud:artifactregistry', 'cloud:build', 'cloud:dns', 'cloud:spanner', 'cloud:bigtable', 'cloud:vertex', 'cloud:vertex-jobs', 'cloud:documentai', 'cloud:trace', 'cloud:ops', 'cloud:ai', 'cloud:ops-extras', 'firebase:management', 'firebase:firestore', 'firebase:database', 'firebase:auth', 'firebase:remoteconfig', 'firebase:messaging', 'firebase:hosting', 'firebase:rules', 'firebase:appdistribution', 'firebase:extras', 'maps:platform', 'maps:environment', 'media:youtube', 'media:youtube-management', 'ai:gemini', 'ai:gemini-extras', 'services:search', 'services:translate-glossaries', 'analytics:ga4', 'developer:knowledge', 'developer:proxy', 'discovery', 'workflow:workspace', 'workflow:cloud'];
export declare const EnvConfigSchema: z.ZodObject<{
    MCP_TRANSPORT: z.ZodDefault<z.ZodEnum<{
        http: "http";
        stdio: "stdio";
    }>>;
    LOG_LEVEL: z.ZodDefault<z.ZodEnum<{
        debug: "debug";
        error: "error";
        fatal: "fatal";
        info: "info";
        silent: "silent";
        trace: "trace";
        warn: "warn";
    }>>;
    HOST: z.ZodDefault<z.ZodString>;
    PORT: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_HTTP_BEARER_TOKEN: z.ZodOptional<z.ZodString>;
    MCP_HTTP_BEARER_TOKENS: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<Map<string, string>, string>>>;
    MCP_HTTP_PUBLIC_URL: z.ZodOptional<z.ZodString>;
    MCP_HTTP_DOCUMENTATION_URL: z.ZodOptional<z.ZodString>;
    MCP_HTTP_OAUTH_ISSUER: z.ZodOptional<z.ZodString>;
    MCP_HTTP_OAUTH_SERVER_ENABLED: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_HTTP_OAUTH_STATE_PATH: z.ZodOptional<z.ZodString>;
    MCP_HTTP_OAUTH_GOOGLE_PRESET: z.ZodDefault<z.ZodString>;
    MCP_HTTP_OAUTH_GOOGLE_SCOPES: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string[], string>>>;
    MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS: z.ZodOptional<z.ZodString>;
    ALLOW_UNAUTHENTICATED_LOOPBACK: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    MCP_ALLOWED_ORIGINS: z.ZodDefault<z.ZodPipe<z.ZodString, z.ZodTransform<string[], string>>>;
    MCP_MAX_BODY_BYTES: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_TOOL_TIMEOUT_MS: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_RATE_LIMIT_RPM: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_READ_CACHE_TTL_MS: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_READ_CACHE_MAX_ENTRIES: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_PROXY_ENABLED: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    MCP_DEFERRED_TOOLS: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    READ_ONLY: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    REQUIRE_CONFIRMATION: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    ENABLED_MODULES: z.ZodDefault<z.ZodPipe<z.ZodString, z.ZodTransform<string[], string>>>;
    ENABLED_TOOLS: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string[], string>>>;
    GOOGLE_MCP_MASTER_KEY: z.ZodOptional<z.ZodString>;
    GOOGLE_MCP_TOKEN_STORE_PATH: z.ZodDefault<z.ZodString>;
    GOOGLE_OAUTH_CLIENT_ID: z.ZodOptional<z.ZodString>;
    GOOGLE_OAUTH_CLIENT_SECRET: z.ZodOptional<z.ZodString>;
    GOOGLE_OAUTH_REDIRECT_URI: z.ZodDefault<z.ZodString>;
    GOOGLE_CLOUD_PROJECT: z.ZodOptional<z.ZodString>;
    GOOGLE_APPLICATION_CREDENTIALS: z.ZodOptional<z.ZodString>;
    GOOGLE_API_KEY: z.ZodOptional<z.ZodString>;
    GOOGLE_GEMINI_API_KEY: z.ZodOptional<z.ZodString>;
    GOOGLE_CSE_CX: z.ZodOptional<z.ZodString>;
    GOOGLE_CSE_KEY: z.ZodOptional<z.ZodString>;
    DISCOVERY_CACHE_DIR: z.ZodDefault<z.ZodString>;
    DISCOVERY_APPROVED_MANIFEST: z.ZodDefault<z.ZodString>;
}, z.core.$strip>;
export type AppConfig = z.infer<typeof EnvConfigSchema>;
export declare function loadConfig(env?: NodeJS.ProcessEnv): AppConfig;
