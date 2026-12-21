import { z } from 'zod';
import type { IntegrationModule } from '../integrations/types.js';
export declare const DISCOVERY_DIRECTORY_URL = "https://discovery.googleapis.com/discovery/v1/apis";
export declare const DISCOVERY_DOC_URL = "https://{api}.googleapis.com/$discovery/rest?version={version}";
export declare const ApprovedDiscoveryEntrySchema: z.ZodObject<{
    toolName: z.ZodString;
    apiName: z.ZodString;
    version: z.ZodString;
    methodId: z.ZodString;
    httpMethod: z.ZodEnum<{
        DELETE: "DELETE";
        GET: "GET";
        PATCH: "PATCH";
        POST: "POST";
        PUT: "PUT";
    }>;
    rootUrl: z.ZodString;
    pathTemplate: z.ZodString;
    requiredScopes: z.ZodDefault<z.ZodArray<z.ZodString>>;
    riskLevel: z.ZodEnum<{
        destructive: "destructive";
        external_send: "external_send";
        read: "read";
        write: "write";
    }>;
}, z.core.$strip>;
export declare const ApprovedManifestSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    entries: z.ZodDefault<z.ZodArray<z.ZodObject<{
        toolName: z.ZodString;
        apiName: z.ZodString;
        version: z.ZodString;
        methodId: z.ZodString;
        httpMethod: z.ZodEnum<{
            DELETE: "DELETE";
            GET: "GET";
            PATCH: "PATCH";
            POST: "POST";
            PUT: "PUT";
        }>;
        rootUrl: z.ZodString;
        pathTemplate: z.ZodString;
        requiredScopes: z.ZodDefault<z.ZodArray<z.ZodString>>;
        riskLevel: z.ZodEnum<{
            destructive: "destructive";
            external_send: "external_send";
            read: "read";
            write: "write";
        }>;
    }, z.core.$strip>>>;
}, z.core.$strip>;
export type ApprovedDiscoveryEntry = z.infer<typeof ApprovedDiscoveryEntrySchema>;
export type ApprovedManifest = z.infer<typeof ApprovedManifestSchema>;
export declare function loadApprovedManifest(manifestPath: string): Promise<ApprovedManifest>;
export declare function buildSafeDiscoveryUrl(entry: ApprovedDiscoveryEntry, pathParams: Record<string, string>): string;
export interface DiscoveryMetaOptions {
    fetchFn?: typeof fetch;
    /** Approved manifest path — consulted to compute approvedForExecution per API. */
    manifestPath?: string;
    /** On-disk cache directory for Discovery documents (DISCOVERY_CACHE_DIR). */
    cacheDir?: string;
    /** Cache TTL in milliseconds for cached discovery documents. */
    cacheTtlMs?: number;
}
export declare function createDiscoveryMetaModule(options?: DiscoveryMetaOptions): IntegrationModule;
