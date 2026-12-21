import { z } from 'zod';
export declare const DEFAULT_ENABLED_MODULES: readonly ['workspace:gmail', 'workspace:drive', 'workspace:docs', 'workspace:sheets', 'workspace:calendar', 'workspace:slides', 'workspace:tasks', 'workspace:chat', 'workspace:people', 'workspace:forms', 'workspace:keep', 'workspace:meet', 'workspace:script', 'workspace:groups', 'cloud:storage', 'cloud:bigquery', 'cloud:logging', 'cloud:platform', 'cloud:functions', 'cloud:scheduler', 'cloud:tasks', 'cloud:kms', 'cloud:gke', 'cloud:artifactregistry', 'cloud:build', 'cloud:dns', 'cloud:spanner', 'cloud:bigtable', 'cloud:vertex', 'firebase:management', 'firebase:firestore', 'firebase:database', 'firebase:auth', 'firebase:remoteconfig', 'firebase:messaging', 'firebase:hosting', 'firebase:rules', 'firebase:appdistribution', 'maps:platform', 'media:youtube', 'ai:gemini', 'services:search', 'services:translate', 'services:books', 'developer:knowledge', 'discovery', 'workflow:workspace', 'workflow:cloud'];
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
    ALLOW_UNAUTHENTICATED_LOOPBACK: z.ZodDefault<z.ZodPipe<z.ZodEnum<{
        0: "0";
        1: "1";
        false: "false";
        true: "true";
    }>, z.ZodTransform<boolean, "0" | "1" | "false" | "true">>>;
    MCP_ALLOWED_ORIGINS: z.ZodDefault<z.ZodPipe<z.ZodString, z.ZodTransform<string[], string>>>;
    MCP_MAX_BODY_BYTES: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    MCP_TOOL_TIMEOUT_MS: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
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
