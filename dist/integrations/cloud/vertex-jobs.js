import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * v0.5.0 Vertex AI jobs module: batch prediction pipelines (create over
 * Vertex models or BigQuery input, list/get/cancel) and supervised LLM tuning
 * jobs (create with training dataset + hyperparameters, list/get/cancel).
 */
export const vertexJobsModule = {
    id: 'cloud:vertex-jobs',
    category: 'cloud',
    displayName: 'Vertex AI Batch Prediction & Tuning Jobs',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM],
    tools: [
        // ---------------------------------------------------------------- batch prediction
        {
            name: 'google_vertex_create_batch_prediction_job',
            service: 'cloud_vertex',
            title: 'Create Vertex AI Batch Prediction Job',
            description: 'Submit a batch prediction job: a Vertex model (with optional endpoint deployment) or a BigQuery model, input from Cloud Storage (jsonl/csv) or BigQuery, predictions written to GCS or a BigQuery table.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                displayName: z.string().min(1).max(128),
                model: z.string().min(1).describe('Model resource name, e.g. projects/P/locations/R/models/M (optionally @v1) — or a BigQuery model reference bq://...'),
                gcsInputUris: z.array(z.string().regex(/^gs:\/\//).min(3)).min(1).max(10).optional().describe('Input Cloud Storage objects (required for GCS input).'),
                gcsOutputUriPrefix: z.string().regex(/^gs:\/\//).min(3).optional().describe('Output directory, e.g. gs://bucket/output/ (required for GCS output).'),
                instancesFormat: z.enum(['jsonl', 'csv', 'text', 'tf-record', 'file-list']).optional().default('jsonl'),
                predictionsFormat: z.enum(['jsonl', 'csv', 'text']).optional(),
                generateExplanation: z.boolean().optional(),
                machineType: z.string().optional().describe('Dedicated resources machine type, e.g. n1-standard-8 (else automatic).'),
                startingReplicaCount: z.number().int().min(1).max(100).optional(),
                maxReplicaCount: z.number().int().min(1).max(100).optional(),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.batchPredictionJobs.create({
                    parent: `projects/${input.project}/locations/${input.region}`,
                    requestBody: {
                        displayName: input.displayName,
                        model: input.model,
                        inputConfig: input.gcsInputUris
                            ? { instancesFormat: input.instancesFormat, gcsSource: { uris: input.gcsInputUris } }
                            : undefined,
                        outputConfig: input.gcsOutputUriPrefix
                            ? { predictionsFormat: input.predictionsFormat ?? 'jsonl', gcsDestination: { outputUriPrefix: input.gcsOutputUriPrefix } }
                            : undefined,
                        ...(input.generateExplanation ? { generateExplanation: true } : {}),
                        dedicatedResources: input.machineType
                            ? {
                                machineSpec: { machineType: input.machineType },
                                startingReplicaCount: input.startingReplicaCount ?? 1,
                                maxReplicaCount: input.maxReplicaCount ?? input.startingReplicaCount ?? 1,
                            }
                            : undefined,
                    },
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { job: data.name ?? 'unknown', displayName: data.displayName, state: data.state };
            },
        },
        {
            name: 'google_vertex_list_batch_prediction_jobs',
            service: 'cloud_vertex',
            title: 'List Vertex AI Batch Prediction Jobs',
            description: 'List batch prediction jobs in a project/location with an optional state filter.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
                filter: z.string().optional().describe('Filter, e.g. state=JOB_STATE_SUCCEEDED or displayName="my-batch".'),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.batchPredictionJobs.list({
                    parent: `projects/${input.project}/locations/${input.region}`,
                    pageSize: input.pageSize,
                    pageToken: input.pageToken,
                    ...(input.filter ? { filter: input.filter } : {}),
                }, { signal: ctx.abortSignal });
                const jobs = (res.data.batchPredictionJobs ?? []).map((job) => ({
                    name: job.name,
                    displayName: job.displayName,
                    state: job.state,
                    createTime: job.createTime,
                    model: job.model,
                }));
                return { jobs, nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_vertex_get_batch_prediction_job',
            service: 'cloud_vertex',
            title: 'Get Vertex AI Batch Prediction Job',
            description: 'Fetch one batch prediction job (state, input/output config, errors, model).',
            inputSchema: z.object({
                name: z.string().min(1).describe('Job resource name: projects/{p}/locations/{r}/batchPredictionJobs/{id}.'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.batchPredictionJobs.get({ name: input.name }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_vertex_cancel_batch_prediction_job',
            service: 'cloud_vertex',
            title: 'Cancel Vertex AI Batch Prediction Job',
            description: 'Request cancellation of a running batch prediction job.',
            inputSchema: z.object({
                name: z.string().min(1).describe('Job resource name: projects/{p}/locations/{r}/batchPredictionJobs/{id}.'),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                await aiplatform.projects.locations.batchPredictionJobs.cancel({ name: input.name }, { signal: ctx.abortSignal });
                return { cancelled: true, name: input.name };
            },
        },
        // ---------------------------------------------------------------- tuning
        {
            name: 'google_vertex_create_tuning_job',
            service: 'cloud_vertex',
            title: 'Create Vertex AI Tuning Job (Supervised)',
            description: 'Submit a supervised tuning job for a Gemini base model: training dataset from Cloud Storage (jsonl with prompt/completion pairs), epoch count, learning-rate multiplier and adapter size.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                description: z.string().min(1).max(256).optional().describe('Free-form description of the tuning job.'),
                baseModel: z.string().min(1).describe('Base model resource, e.g. publishers/google/models/gemini-2.0-flash-001.'),
                trainingDatasetUri: z.string().min(3).describe('gs:// URI of the jsonl training dataset ({"messages":[...]} lines).'),
                tunedModelDisplayName: z.string().min(1).max(128).optional(),
                epochCount: z.number().int().min(1).max(200).optional(),
                learningRateMultiplier: z.number().min(0.001).max(100).optional(),
                adapterSize: z.enum(['ADAPTER_SIZE_ONE', 'ADAPTER_SIZE_TWO', 'ADAPTER_SIZE_FOUR', 'ADAPTER_SIZE_EIGHT', 'ADAPTER_SIZE_SIXTEEN', 'ADAPTER_SIZE_THIRTY_TWO']).optional(),
                validationDatasetUri: z.string().min(3).optional().describe('gs:// URI of the held-out validation jsonl dataset.'),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.tuningJobs.create({
                    parent: `projects/${input.project}/locations/${input.region}`,
                    requestBody: {
                        baseModel: input.baseModel,
                        supervisedTuningSpec: {
                            trainingDatasetUri: input.trainingDatasetUri,
                            ...(input.validationDatasetUri ? { validationDatasetUri: input.validationDatasetUri } : {}),
                            ...(input.epochCount || input.learningRateMultiplier || input.adapterSize
                                ? {
                                    hyperParameters: {
                                        ...(input.epochCount ? { epochCount: String(input.epochCount) } : {}),
                                        ...(input.learningRateMultiplier ? { learningRateMultiplier: input.learningRateMultiplier } : {}),
                                        ...(input.adapterSize ? { adapterSize: input.adapterSize } : {}),
                                    },
                                }
                                : {}),
                        },
                        ...(input.description ? { description: input.description } : {}),
                        ...(input.tunedModelDisplayName ? { tunedModelDisplayName: input.tunedModelDisplayName } : {}),
                    },
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { tuningJob: data.name ?? 'unknown', state: data.state };
            },
        },
        {
            name: 'google_vertex_list_tuning_jobs',
            service: 'cloud_vertex',
            title: 'List Vertex AI Tuning Jobs',
            description: 'List tuning jobs in a project/location with an optional state filter.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
                filter: z.string().optional().describe('Filter, e.g. state=JOB_STATE_SUCCEEDED.'),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.tuningJobs.list({
                    parent: `projects/${input.project}/locations/${input.region}`,
                    pageSize: input.pageSize,
                    pageToken: input.pageToken,
                    ...(input.filter ? { filter: input.filter } : {}),
                }, { signal: ctx.abortSignal });
                const jobs = (res.data.tuningJobs ?? []).map((job) => ({
                    name: job.name,
                    description: job.description,
                    state: job.state,
                    baseModel: job.baseModel,
                    tunedModel: job.tunedModelEndpoint ?? job.tunedModel?.endpoint,
                    createTime: job.createTime,
                }));
                return { tuningJobs: jobs, nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_vertex_get_tuning_job',
            service: 'cloud_vertex',
            title: 'Get Vertex AI Tuning Job',
            description: 'Fetch one tuning job (spec, state, tuned model endpoint, error details).',
            inputSchema: z.object({
                name: z.string().min(1).describe('Tuning job resource name: projects/{p}/locations/{r}/tuningJobs/{id}.'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.tuningJobs.get({ name: input.name }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_vertex_cancel_tuning_job',
            service: 'cloud_vertex',
            title: 'Cancel Vertex AI Tuning Job',
            description: 'Request cancellation of a running tuning job.',
            inputSchema: z.object({
                name: z.string().min(1).describe('Tuning job resource name: projects/{p}/locations/{r}/tuningJobs/{id}.'),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                await aiplatform.projects.locations.tuningJobs.cancel({ name: input.name }, { signal: ctx.abortSignal });
                return { cancelled: true, name: input.name };
            },
        },
    ],
};
//# sourceMappingURL=vertex-jobs.js.map