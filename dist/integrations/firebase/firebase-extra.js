import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const FIREBASE_WRITE = 'https://www.googleapis.com/auth/firebase';
const FIREBASE_MESSAGING = 'https://www.googleapis.com/auth/firebase.messaging';
function firestoreDocPath(project, documentPath, databaseId) {
    return `projects/${project}/databases/${databaseId}/documents/${documentPath.replace(/^\/+/, '')}`;
}
function documentsRoot(project, databaseId) {
    return `projects/${project}/databases/${databaseId}/documents`;
}
function wrapValue(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    }
    if (typeof value === 'boolean') {
        return { booleanValue: value };
    }
    if (value === null) {
        return { nullValue: null };
    }
    return { stringValue: String(value) };
}
function toFirestoreFields(fields) {
    const out = {};
    for (const [key, value] of Object.entries(fields)) {
        out[key] = wrapValue(value);
    }
    return out;
}
/**
 * v0.4.0 Firebase expansion: Firestore document updates, batch writes,
 * aggregation queries and index inventory; Security Rules ruleset
 * create/get/release; Hosting channels; FCM multicast; project linking.
 */
export const firebaseExtraModule = {
    id: 'firebase:extras',
    category: 'firebase',
    displayName: 'Firebase Extras (Firestore writes/aggregation/indexes, Rules publishing, Hosting channels, FCM multicast)',
    mode: 'hybrid',
    requiredScopes: [FIREBASE_WRITE],
    tools: [
        // --- Firestore --------------------------------------------------------------
        {
            name: 'google_firestore_update_document',
            service: 'firebase_firestore',
            title: 'Update Firestore Document',
            description: 'Patch selected fields of a Firestore document (leaves other fields untouched).',
            inputSchema: z.object({
                project: z.string().min(1),
                documentPath: z.string().min(1).describe('Document path relative to the database, e.g. users/alice'),
                databaseId: z.string().default('(default)'),
                fields: z.record(z.string(), z.unknown()).describe('Flat JSON object of the fields to change.'),
                createIfMissing: z.boolean().default(false).describe('Create the document if it does not exist yet.'),
            }),
            requiredScopes: [FIREBASE_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_WRITE]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const updateMask = Object.keys(input.fields).join(',');
                if (!updateMask) {
                    return { updated: false, note: 'No fields supplied.' };
                }
                const res = await firestore.projects.databases.documents.patch({
                    name: firestoreDocPath(input.project, input.documentPath, input.databaseId),
                    requestBody: {
                        fields: toFirestoreFields(input.fields),
                        updateMask: { fieldPaths: Object.keys(input.fields) },
                    },
                    'currentDocument.exists': input.createIfMissing ? undefined : true,
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { name: data.name, updateTime: data.updateTime };
            },
        },
        {
            name: 'google_firestore_batch_write',
            service: 'firebase_firestore',
            title: 'Firestore Batch Write',
            description: 'Atomically apply up to 20 document updates/deletes in one batch.',
            inputSchema: z.object({
                project: z.string().min(1),
                databaseId: z.string().default('(default)'),
                writes: z
                    .array(z.union([
                    z.object({
                        documentPath: z.string().min(1).describe('Path relative to the database, e.g. users/alice'),
                        fields: z.record(z.string(), z.unknown()),
                        updateMask: z.array(z.string().min(1)).optional().describe('Fields to update; defaults to all supplied fields.'),
                    }),
                    z.object({
                        deletePath: z.string().min(1).describe('Document path to delete'),
                    }),
                ]))
                    .min(1)
                    .max(20),
            }),
            requiredScopes: [FIREBASE_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_WRITE]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const writes = input.writes.map((w) => {
                    if ('deletePath' in w && w.deletePath) {
                        return { delete: firestoreDocPath(input.project, w.deletePath, input.databaseId) };
                    }
                    const fields = w.fields ?? {};
                    const docPath = firestoreDocPath(input.project, w.documentPath ?? '', input.databaseId);
                    const mask = w.updateMask ?? Object.keys(fields);
                    return {
                        update: {
                            name: docPath,
                            fields: toFirestoreFields(fields),
                        },
                        updateMask: { fieldPaths: mask },
                    };
                });
                const res = await firestore.projects.databases.documents.batchWrite({
                    database: `projects/${input.project}/databases/${input.databaseId}`,
                    requestBody: { writes },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_firestore_run_aggregation_query',
            service: 'firebase_firestore',
            title: 'Run Firestore Aggregation',
            description: 'Run a server-side aggregation (COUNT) over a collection, optionally with a field filter.',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1),
                databaseId: z.string().default('(default)'),
                fieldPath: z.string().optional().describe('Optional field filter path'),
                operator: z.enum(['EQUAL', 'LESS_THAN', 'LESS_THAN_OR_EQUAL', 'GREATER_THAN', 'GREATER_THAN_OR_EQUAL', 'NOT_EQUAL', 'IN', 'ARRAY_CONTAINS']).default('EQUAL'),
                value: z.unknown().optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-platform.read-only'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-platform.read-only']);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const structuredQuery = {
                    from: [{ collectionId: input.collectionId }],
                };
                if (input.fieldPath !== undefined && input.value !== undefined) {
                    structuredQuery['where'] = {
                        fieldFilter: { field: { fieldPath: input.fieldPath }, op: input.operator, value: wrapValue(input.value) },
                    };
                }
                const res = await firestore.projects.databases.documents.runAggregationQuery({
                    parent: documentsRoot(input.project, input.databaseId),
                    requestBody: {
                        structuredAggregationQuery: {
                            aggregations: [{ count: {} }],
                            structuredQuery,
                        },
                    },
                }, { signal: ctx.abortSignal });
                const raw = res.data;
                const entries = Array.isArray(raw) ? raw : [];
                const rows = entries.map((entry) => entry.result).filter(Boolean);
                return { aggregationResults: rows };
            },
        },
        {
            name: 'google_firestore_list_indexes',
            service: 'firebase_firestore',
            title: 'List Firestore Indexes',
            description: 'List the composite indexes defined for a collection (fields, query scope, state).',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1),
                databaseId: z.string().default('(default)'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-platform.read-only'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-platform.read-only']);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const res = await firestore.projects.databases.collectionGroups.indexes.list({
                    parent: `projects/${input.project}/databases/${input.databaseId}/collectionGroups/${input.collectionId}`,
                    pageSize: input.pageSize,
                }, { signal: ctx.abortSignal });
                return { indexes: res.data.indexes ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        // --- Security Rules ------------------------------------------------------------
        {
            name: 'google_rules_get_ruleset',
            service: 'firebase_rules',
            title: 'Get Ruleset Source',
            description: 'Fetch the full source files of a Firebase Security Rules ruleset (Firestore, Storage or RTDB rules).',
            inputSchema: z.object({ rulesetName: z.string().regex(/^projects\/[a-z0-9-]+\/rulesets\/[A-Za-z0-9_-]+$/) }),
            requiredScopes: ['https://www.googleapis.com/auth/firebase.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/firebase.readonly']);
                const rules = google.firebaserules({ version: 'v1', auth: auth });
                const res = await rules.projects.rulesets.get({ name: input.rulesetName }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_rules_create_ruleset',
            service: 'firebase_rules',
            title: 'Create Ruleset',
            description: 'Upload a new Firebase Security Rules ruleset from source text (does not release it yet).',
            inputSchema: z.object({
                project: z.string().min(1),
                files: z
                    .array(z.object({
                    name: z.string().min(1).max(63).describe('File name, e.g. firestore.rules, storage.rules, realtime.rules.'),
                    content: z.string().min(1).max(500_000),
                }))
                    .min(1)
                    .max(10),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/firebase'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/firebase']);
                const rules = google.firebaserules({ version: 'v1', auth: auth });
                const res = await rules.projects.rulesets.create({
                    name: `projects/${input.project}`,
                    requestBody: {
                        source: {
                            files: input.files.map((f) => ({
                                name: f.name,
                                content: f.content,
                            })),
                        },
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_rules_release_ruleset',
            service: 'firebase_rules',
            title: 'Release Ruleset',
            description: 'Release a ruleset to a named release (cloud.firestore / firebase.storage / firebase.database).',
            inputSchema: z.object({
                project: z.string().min(1),
                releaseName: z.enum(['cloud.firestore', 'firebase.storage', 'firebase.database']),
                rulesetName: z.string().regex(/^projects\/[a-z0-9-]+\/rulesets\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/firebase'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/firebase']);
                const rules = google.firebaserules({ version: 'v1', auth: auth });
                const res = await rules.projects.releases.create({
                    name: `projects/${input.project}/releases/${input.releaseName}`,
                    requestBody: { name: input.rulesetName },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Hosting ---------------------------------------------------------------------
        {
            name: 'google_firebase_list_channels',
            service: 'firebase_hosting',
            title: 'List Hosting Channels',
            description: 'List the preview/live channels of a Hosting site with their release history pointers.',
            inputSchema: z.object({
                site: z.string().min(1).describe('Hosting site id, e.g. my-site (from google_firebase_list_sites).'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/firebase.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/firebase.readonly']);
                const hosting = google.firebasehosting({ version: 'v1beta1', auth: auth });
                const res = await hosting.sites.channels.list({ parent: `sites/${input.site}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { channels: res.data.channels ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        // --- Messaging (FCM) --------------------------------------------------------------
        {
            name: 'google_firebase_send_multicast',
            service: 'firebase_messaging',
            title: 'Send FCM Multicast',
            description: 'Send the same FCM message to up to 50 device registration tokens (one messages:send per token; partial failures reported per token). [external_send]',
            inputSchema: z.object({
                project: z.string().min(1),
                tokens: z.array(z.string().min(100).max(4096)).min(1).max(50),
                title: z.string().max(200).optional(),
                body: z.string().max(500).optional(),
                data: z.record(z.string(), z.string()).optional().describe('Key/value data payload (string values only).'),
            }),
            requiredScopes: [FIREBASE_MESSAGING],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_MESSAGING]);
                const fcm = google.fcm({ version: 'v1', auth: auth });
                const messageBase = {
                    data: input.data ?? {},
                };
                if (input.title || input.body) {
                    messageBase['notification'] = { title: input.title, body: input.body };
                }
                const results = [];
                for (const token of input.tokens) {
                    try {
                        const res = await fcm.projects.messages.send({
                            parent: `projects/${input.project}`,
                            requestBody: { message: { ...messageBase, token } },
                        }, { signal: ctx.abortSignal });
                        results.push({ token: token.slice(0, 12) + '…', ok: true, messageId: res.data.name ?? undefined });
                    }
                    catch (err) {
                        results.push({
                            token: token.slice(0, 12) + '…',
                            ok: false,
                            error: err instanceof Error ? err.message.slice(0, 200) : String(err),
                        });
                    }
                }
                return {
                    sent: results.filter((r) => r.ok).length,
                    failed: results.filter((r) => !r.ok).length,
                    results,
                };
            },
        },
        // --- Management --------------------------------------------------------------------
        {
            name: 'google_firebase_link_project',
            service: 'firebase_management',
            title: 'Link GCP Project to Firebase',
            description: 'Provision Firebase resources on an existing Google Cloud project (projects.addFirebase).',
            inputSchema: z.object({ project: z.string().min(1).describe('GCP project id or number.') }),
            requiredScopes: [CLOUD_PLATFORM, 'https://www.googleapis.com/auth/firebase'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM, 'https://www.googleapis.com/auth/firebase']);
                const firebase = google.firebase({ version: 'v1beta1', auth: auth });
                const res = await firebase.projects.addFirebase({ project: `projects/${input.project}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
    ],
};
//# sourceMappingURL=firebase-extra.js.map