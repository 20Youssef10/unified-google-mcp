import { google } from 'googleapis';
import { z } from 'zod';
const GROUPS_READ = 'https://www.googleapis.com/auth/cloud-identity.groups.readonly';
/**
 * Google Groups via the Cloud Identity Groups API (read-only). Listing
 * requires a Workspace customer resource (customers/{customer_id}); consumer
 * accounts without an organisation cannot enumerate groups.
 */
export const groupsModule = {
    id: 'workspace:groups',
    category: 'workspace',
    displayName: 'Google Groups (Cloud Identity)',
    mode: 'direct_rest',
    requiredScopes: [GROUPS_READ],
    tools: [
        {
            name: 'google_groups_list_groups',
            service: 'groups',
            title: 'List Google Groups',
            description: 'List Google Workspace groups under a customer, e.g. parent "customers/C046psxkn" (find the ID in Admin console → Account settings).',
            inputSchema: z.object({
                parent: z
                    .string()
                    .regex(/^(customers|identitysources)\/[A-Za-z0-9_-]+$/)
                    .describe('customers/{customer_id} for Google Groups, or identitysources/{id} for external-identity groups'),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [GROUPS_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GROUPS_READ]);
                const cloudidentity = google.cloudidentity({ version: 'v1', auth: auth });
                const res = await cloudidentity.groups.list({ parent: input.parent, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { groups: res.data.groups ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_groups_list_memberships',
            service: 'groups',
            title: 'List Group Members',
            description: 'List members of a Google Workspace group by its resource name, e.g. groups/3zyx123.',
            inputSchema: z.object({
                group: z.string().regex(/^groups\/[A-Za-z0-9_-]+$/),
                pageSize: z.number().int().min(1).max(100).default(50),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [GROUPS_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GROUPS_READ]);
                const cloudidentity = google.cloudidentity({ version: 'v1', auth: auth });
                const res = await cloudidentity.groups.memberships.list({ parent: input.group, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { memberships: res.data.memberships ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=groups.js.map