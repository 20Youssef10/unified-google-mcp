import { google } from 'googleapis';
import { z } from 'zod';
const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';
/**
 * Firebase App Distribution (v1): release inventory for a registered
 * app — read-only posture. Distribution actions stay manual.
 */
export const firebaseAppDistributionModule = {
    id: 'firebase:appdistribution',
    category: 'firebase',
    displayName: 'Firebase App Distribution',
    mode: 'hybrid',
    requiredScopes: [FIREBASE_READ],
    tools: [
        {
            name: 'google_firebase_appdistribution_list_releases',
            service: 'firebase_appdistribution',
            title: 'List App Distribution Releases',
            description: 'List releases distributed for a Firebase app (version codes, release notes summary, testers count).',
            inputSchema: z.object({
                parent: z
                    .string()
                    .regex(/^projects\/[A-Za-z0-9._:-]+\/apps\/[A-Za-z0-9._:-]+$/)
                    .describe('App resource name, e.g. projects/123456/apps/1:123456:android:com.example.app'),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [FIREBASE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_READ]);
                const appdist = google.firebaseappdistribution({ version: 'v1', auth: auth });
                const res = await appdist.projects.apps.releases.list({ parent: input.parent, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { releases: res.data.releases ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=appdistribution.js.map