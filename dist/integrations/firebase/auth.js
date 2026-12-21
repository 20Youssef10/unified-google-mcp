import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * Firebase Authentication project administration (Identity Toolkit v2).
 * Only non-PII project configuration and tenant inventory are exposed;
 * user records are deliberately not enumerated through this module.
 */
export const firebaseAuthAdminModule = {
    id: 'firebase:auth',
    category: 'firebase',
    displayName: 'Firebase Authentication (Admin)',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_firebase_auth_get_config',
            service: 'firebase_auth',
            title: 'Get Firebase Auth Config',
            description: 'Fetch the Firebase/Identity Platform project auth configuration (providers, domains, policies).',
            inputSchema: z.object({
                project: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const identitytoolkit = google.identitytoolkit({ version: 'v2', auth: auth });
                const res = await identitytoolkit.projects.getConfig({ name: `projects/${input.project}/config` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_firebase_auth_list_tenants',
            service: 'firebase_auth',
            title: 'List Firebase Auth Tenants',
            description: 'List Identity Platform tenants (requires multi-tenancy enabled on the project). Tenant names only, no user records.',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const identitytoolkit = google.identitytoolkit({ version: 'v2', auth: auth });
                const res = await identitytoolkit.projects.tenants.list({ parent: `projects/${input.project}`, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { tenants: res.data.tenants ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=auth.js.map