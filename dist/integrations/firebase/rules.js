import { google } from 'googleapis';
import { z } from 'zod';
const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';
/**
 * Firebase Security Rules (firebaserules v1): ruleset inventory and
 * release mapping — read-only posture. Rule source payloads are returned
 * as untrusted external content.
 */
export const firebaseRulesModule = {
    id: 'firebase:rules',
    category: 'firebase',
    displayName: 'Firebase Security Rules',
    mode: 'hybrid',
    requiredScopes: [FIREBASE_READ],
    tools: [
        {
            name: 'google_firebase_rules_list_rulesets',
            service: 'firebase_rules',
            title: 'List Firebase Rulesets',
            description: 'List Firebase Security Rules rulesets for a project (services, source metadata).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [FIREBASE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_READ]);
                const rules = google.firebaserules({ version: 'v1', auth: auth });
                const res = await rules.projects.rulesets.list({ name: `projects/${input.project}`, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { rulesets: res.data.rulesets ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_firebase_rules_list_releases',
            service: 'firebase_rules',
            title: 'List Firebase Rules Releases',
            description: 'List which ruleset is live for each service (firestore, storage) in a Firebase project.',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [FIREBASE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_READ]);
                const rules = google.firebaserules({ version: 'v1', auth: auth });
                const res = await rules.projects.releases.list({ name: `projects/${input.project}`, pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { releases: res.data.releases ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=rules.js.map