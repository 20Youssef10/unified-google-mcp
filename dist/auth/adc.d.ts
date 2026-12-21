import { GoogleAuth } from 'google-auth-library';
export type AuthMode = 'oauth' | 'adc' | 'auto';
export interface AdcAuthOptions {
    /** GOOGLE_CLOUD_PROJECT if set; otherwise ADC discovers the project lazily. */
    projectId?: string;
}
/**
 * Application Default Credentials (ADC) helper.
 *
 * Resolves credentials from (in order): GOOGLE_APPLICATION_CREDENTIALS
 * service-account key file, gcloud workload identity, or the well-known
 * gcloud/Cloud Shell credentials file. Used as a fallback for Google Cloud
 * tools when no interactive OAuth account is stored — typical for
 * service/headless deployments.
 */
export declare class AdcAuthManager {
    private readonly options;
    private readonly authsByScopeKey;
    constructor(options?: AdcAuthOptions);
    /** Cheap synchronous probe: is a service-account key file configured? */
    isServiceAccountConfigured(): boolean;
    /**
     * Returns a credential-bearing GoogleAuth client for the given scopes.
     * Cached per scope-set to avoid re-reading the key file on every call.
     */
    getAuthClient(requiredScopes: readonly string[]): Promise<GoogleAuth>;
    /** Best-effort project id: explicit config, then credential-detected. */
    getProjectId(): Promise<string | undefined>;
}
