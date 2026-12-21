import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * v0.4.0 Cloud Translation API v3 expansion: glossary management
 * (create/list/get/delete) for consistent translation of domain terms.
 * Glossary creation is a long-running operation; the operation name is
 * returned for status checks.
 */
export const translateExtraModule = {
    id: 'services:translate-glossaries',
    category: 'services',
    displayName: 'Cloud Translation Glossaries (v3)',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_translate_list_glossaries',
            service: 'translate',
            title: 'List Translation Glossaries',
            description: 'List glossaries in a project/location (entry counts, language pairs).',
            inputSchema: z.object({
                project: z.string().min(1),
                location: z.string().default('us-central1').describe('Glossary region — must match the glossary location, e.g. us-central1 or global.'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const translate = google.translate({ version: 'v3', auth: auth });
                const res = await translate.projects.locations.glossaries.list({
                    parent: `projects/${input.project}/locations/${input.location}`,
                    pageSize: input.pageSize,
                }, { signal: ctx.abortSignal });
                return { glossaries: res.data.glossaries ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_translate_get_glossary',
            service: 'translate',
            title: 'Get Translation Glossary',
            description: 'Fetch one glossary\u0027s definition (languages, entry count, GCS source).',
            inputSchema: z.object({
                glossary: z.string().regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/glossaries\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const translate = google.translate({ version: 'v3', auth: auth });
                const res = await translate.projects.locations.glossaries.get({ name: input.glossary }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_translate_create_glossary',
            service: 'translate',
            title: 'Create Translation Glossary',
            description: 'Create a glossary from a TSV/CSV file in Cloud Storage (equal or language-pair variants). Returns the long-running operation.',
            inputSchema: z.object({
                project: z.string().min(1),
                location: z.string().default('us-central1'),
                glossaryId: z.string().min(1).max(40).regex(/^[a-z]([a-z0-9_-]{0,39})$/),
                inputGcsUri: z.string().regex(/^gs:\/\/.+$/).describe('GCS URI of the TSV/CSV glossary file, e.g. gs://bucket/glossary.tsv.'),
                languageCodes: z.array(z.string().min(2).max(8)).min(2).max(10).optional().describe('Equal term set: languages covered, e.g. [en, de].'),
                sourceLanguage: z.string().optional(),
                targetLanguage: z.string().optional().describe('Language pair (with sourceLanguage) instead of languageCodes.'),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const translate = google.translate({ version: 'v3', auth: auth });
                const parent = `projects/${input.project}/locations/${input.location}`;
                const res = await translate.projects.locations.glossaries.create({
                    parent,
                    requestBody: {
                        name: `${parent}/glossaries/${input.glossaryId}`,
                        inputConfig: { gcsSource: { inputUri: input.inputGcsUri } },
                        ...(input.languageCodes?.length
                            ? { languageCodesSet: { languageCodes: input.languageCodes } }
                            : { languagePair: { sourceLanguageCode: input.sourceLanguage, targetLanguageCode: input.targetLanguage } }),
                    },
                }, { signal: ctx.abortSignal });
                return { operation: res.data.name, done: res.data.done };
            },
        },
        {
            name: 'google_translate_delete_glossary',
            service: 'translate',
            title: 'Delete Translation Glossary',
            description: 'Delete a glossary (long-running; entries are removed asynchronously). [destructive]',
            inputSchema: z.object({
                glossary: z.string().regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/glossaries\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const translate = google.translate({ version: 'v3', auth: auth });
                const res = await translate.projects.locations.glossaries.delete({ name: input.glossary }, { signal: ctx.abortSignal });
                return { operation: res.data.name, deleted: true };
            },
        },
    ],
};
//# sourceMappingURL=translate-extra.js.map