import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';
/**
 * Firebase Hosting: site inventory (v1beta1 sites.list) and release
 * history (v1beta1 sites.releases.list) — read-only posture.
 */
export const firebaseHostingModule = {
    id: 'firebase:hosting',
    category: 'firebase',
    displayName: 'Firebase Hosting',
    mode: 'hybrid',
    requiredScopes: [FIREBASE_READ],
    tools: [
        {
            name: 'google_firebase_hosting_list_sites',
            service: 'firebase_hosting',
            title: 'List Firebase Hosting Sites',
            description: 'List Firebase Hosting sites for a Firebase project with their default URLs and release state.',
            inputSchema: z.object({
                project: z.string().min(1).describe('Firebase project id or number'),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [FIREBASE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_READ]);
                const hosting = google.firebasehosting({ version: 'v1beta1', auth: auth });
                const res = await hosting.projects.sites.list({ parent: `projects/${input.project}`, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { sites: res.data.sites ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_firebase_hosting_list_releases',
            service: 'firebase_hosting',
            title: 'List Hosting Releases',
            description: 'List deploy releases for a Firebase Hosting site (version, type, release time).',
            inputSchema: z.object({
                site: z.string().regex(/^sites\/[A-Za-z0-9_-]+$/).describe('Site resource name, e.g. sites/my-site'),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [FIREBASE_READ, CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_READ]);
                const hosting = google.firebasehosting({ version: 'v1beta1', auth: auth });
                const res = await hosting.sites.releases.list({ parent: input.site, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { releases: res.data.releases ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=hosting.js.map