import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const FIREBASE_WRITE = 'https://www.googleapis.com/auth/firebase';
function firestoreDocPath(project, documentPath, databaseId) {
    return `projects/${project}/databases/${databaseId}/documents/${documentPath.replace(/^\/+/, '')}`;
}
function documentsRoot(project, documentPath, databaseId) {
    const root = `projects/${project}/databases/${databaseId}/documents`;
    return documentPath ? `${root}/${documentPath.replace(/^\/+|\/+$/g, '')}` : root;
}
/**
 * Firebase Firestore (Datastore mode of the same v1 API used by GCP, exposed
 * here with a Firebase-first surface): collection discovery, document read,
 * structured queries, document create and delete.
 */
export const firebaseFirestoreModule = {
    id: 'firebase:firestore',
    category: 'firebase',
    displayName: 'Firebase Firestore',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_firestore_list_collections',
            service: 'firebase_firestore',
            title: 'List Firestore Collections',
            description: 'List collection IDs under a document path (or at the database root).',
            inputSchema: z.object({
                project: z.string().min(1),
                documentPath: z.string().optional().describe('Optional parent document path, e.g. users/alice'),
                databaseId: z.string().default('(default)'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const res = await firestore.projects.databases.documents.listCollectionIds({
                    parent: documentsRoot(input.project, input.documentPath, input.databaseId),
                    requestBody: { pageSize: input.pageSize },
                }, { signal: ctx.abortSignal });
                return { collectionIds: res.data.collectionIds ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_firestore_list_documents',
            service: 'firebase_firestore',
            title: 'List Firestore Documents',
            description: 'List documents in a collection with pagination.',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1),
                documentPath: z.string().optional().describe('Optional parent document path for sub-collections'),
                databaseId: z.string().default('(default)'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const res = await firestore.projects.databases.documents.list({
                    parent: documentsRoot(input.project, input.documentPath, input.databaseId),
                    collectionId: input.collectionId,
                    pageSize: input.pageSize,
                }, { signal: ctx.abortSignal });
                return { documents: res.data.documents ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_firestore_get_document',
            service: 'firebase_firestore',
            title: 'Get Firestore Document',
            description: 'Fetch a single Firestore document (fields, createTime, updateTime).',
            inputSchema: z.object({
                project: z.string().min(1),
                documentPath: z.string().min(1).describe('Document path relative to the database, e.g. users/alice'),
                databaseId: z.string().default('(default)'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const res = await firestore.projects.databases.documents.get({ name: firestoreDocPath(input.project, input.documentPath, input.databaseId) }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_firestore_run_query',
            service: 'firebase_firestore',
            title: 'Run Firestore Query',
            description: 'Run a read-only structured query on a collection: field filters, ordering and limit. Executes documents:runQuery.',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1),
                documentPath: z.string().optional().describe('Optional parent document path to query a sub-collection'),
                databaseId: z.string().default('(default)'),
                fieldPath: z.string().min(1).describe('Field to filter on, e.g. status'),
                operator: z.enum(['EQUAL', 'LESS_THAN', 'LESS_THAN_OR_EQUAL', 'GREATER_THAN', 'GREATER_THAN_OR_EQUAL', 'NOT_EQUAL', 'IN', 'ARRAY_CONTAINS']).default('EQUAL'),
                value: z.unknown().describe('Comparison value (string, number or boolean)'),
                limit: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const structuredQuery = {
                    from: [{ collectionId: input.collectionId }],
                    where: {
                        fieldFilter: { field: { fieldPath: input.fieldPath }, op: input.operator, value: { ...wrapValue(input.value) } },
                    },
                    limit: input.limit,
                };
                const res = await firestore.projects.databases.documents.runQuery({
                    parent: documentsRoot(input.project, input.documentPath, input.databaseId),
                    requestBody: { structuredQuery },
                }, { signal: ctx.abortSignal });
                const documents = res.data.map((entry) => entry.document).filter(Boolean);
                return { documents };
            },
        },
        {
            name: 'google_firestore_create_document',
            service: 'firebase_firestore',
            title: 'Create Firestore Document',
            description: 'Create a document with a JSON object payload at collection/{documentId}.',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1),
                documentId: z.string().min(1).max(1500),
                documentPath: z.string().optional().describe('Optional parent document path under which to create'),
                databaseId: z.string().default('(default)'),
                fields: z.record(z.string(), z.unknown()).describe('Flat JSON object; values are stored as Firestore fields'),
            }),
            requiredScopes: [FIREBASE_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_WRITE]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                const res = await firestore.projects.databases.documents.createDocument({
                    parent: documentsRoot(input.project, input.documentPath, input.databaseId),
                    collectionId: input.collectionId,
                    documentId: input.documentId,
                    requestBody: { fields: toFirestoreFields(input.fields) },
                }, { signal: ctx.abortSignal });
                return { name: res.data.name, createTime: res.data.createTime };
            },
        },
        {
            name: 'google_firestore_delete_document',
            service: 'firebase_firestore',
            title: 'Delete Firestore Document',
            description: 'Permanently delete a Firestore document. Destructive; requires explicit confirmation.',
            inputSchema: z.object({
                project: z.string().min(1),
                documentPath: z.string().min(1).describe('Document path relative to the database, e.g. users/alice'),
                databaseId: z.string().default('(default)'),
            }),
            requiredScopes: [FIREBASE_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FIREBASE_WRITE]);
                const firestore = google.firestore({ version: 'v1', auth: auth });
                await firestore.projects.databases.documents.delete({ name: firestoreDocPath(input.project, input.documentPath, input.databaseId) }, { signal: ctx.abortSignal });
                return { deleted: true, documentPath: input.documentPath };
            },
        },
    ],
};
function wrapValue(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    }
    if (typeof value === 'boolean') {
        return { booleanValue: value };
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
//# sourceMappingURL=firestore.js.map