import { GoogleAuth } from 'google-auth-library';
import { McpPlatformError } from '../engine/errors.js';
/**
 * Application Default Credentials (ADC) helper.
 *
 * Resolves credentials from (in order): GOOGLE_APPLICATION_CREDENTIALS
 * service-account key file, gcloud workload identity, or the well-known
 * gcloud/Cloud Shell credentials file. Used as a fallback for Google Cloud
 * tools when no interactive OAuth account is stored — typical for
 * service/headless deployments.
 */
export class AdcAuthManager {
    options;
    authsByScopeKey = new Map();
    constructor(options = {}) {
        this.options = options;
    }
    /** Cheap synchronous probe: is a service-account key file configured? */
    isServiceAccountConfigured() {
        return Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
    }
    /**
     * Returns a credential-bearing GoogleAuth client for the given scopes.
     * Cached per scope-set to avoid re-reading the key file on every call.
     */
    async getAuthClient(requiredScopes) {
        const scopeKey = [...requiredScopes].sort().join(' ');
        const cached = this.authsByScopeKey.get(scopeKey);
        if (cached) {
            return cached;
        }
        const auth = new GoogleAuth({
            scopes: [...requiredScopes],
            ...(this.options.projectId ? { projectId: this.options.projectId } : {}),
        });
        try {
            // Force lazy credential resolution now so misconfiguration surfaces
            // as AUTH_REQUIRED instead of mid-request stack traces.
            await auth.getClient();
        }
        catch (err) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Application Default Credentials unavailable. Set GOOGLE_APPLICATION_CREDENTIALS to a service-account key file, run `gcloud auth application-default login`, or authenticate an OAuth account with `auth login`.', { cause: err });
        }
        this.authsByScopeKey.set(scopeKey, auth);
        return auth;
    }
    /** Best-effort project id: explicit config, then credential-detected. */
    async getProjectId() {
        if (this.options.projectId) {
            return this.options.projectId;
        }
        try {
            const auth = new GoogleAuth({});
            return await auth.getProjectId();
        }
        catch {
            return undefined;
        }
    }
}
//# sourceMappingURL=adc.js.map