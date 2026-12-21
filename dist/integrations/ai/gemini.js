import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-3.5-flash';
/**
 * Gemini AI module built on the public Gemini API (generativelanguage.googleapis.com).
 * Authenticates with an API key (GOOGLE_GEMINI_API_KEY or GOOGLE_API_KEY).
 * Uses the Interactions API (POST /v1beta/interactions).
 */
export function createGeminiModule(fetchFn = fetch, apiKeyOverride) {
    return {
        id: 'ai:gemini',
        category: 'ai',
        displayName: 'Google Gemini API',
        mode: 'direct_rest',
        requiredScopes: [],
        tools: [
            {
                name: 'google_gemini_generate',
                service: 'gemini',
                title: 'Generate Gemini Response',
                description: 'Generate text with a Google Gemini model via the Interactions API (model, input text, optional system instruction, temperature, max tokens and optional JSON response schema).',
                inputSchema: z.object({
                    prompt: z.string().min(1).max(200_000),
                    model: z.string().default(DEFAULT_MODEL).describe('Model name, e.g. gemini-3.5-flash, gemini-4-hydrogen'),
                    systemInstruction: z.string().max(20_000).optional(),
                    temperature: z.number().min(0).max(2).optional(),
                    maxOutputTokens: z.number().int().min(1).max(65_536).optional(),
                    jsonSchema: z
                        .record(z.string(), z.unknown())
                        .optional()
                        .describe('Optional JSON schema to force a structured JSON response'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = apiKeyOverride ?? ctx.apiKey;
                    if (!apiKey) {
                        throw new McpPlatformError('AUTH_REQUIRED', 'Gemini requires GOOGLE_GEMINI_API_KEY (or GOOGLE_API_KEY).');
                    }
                    const generationConfig = {};
                    if (input.temperature !== undefined)
                        generationConfig['temperature'] = input.temperature;
                    if (input.maxOutputTokens !== undefined)
                        generationConfig['max_output_tokens'] = input.maxOutputTokens;
                    if (input.jsonSchema) {
                        generationConfig['response_format'] = {
                            type: 'json_schema',
                            json_schema: { schema: input.jsonSchema },
                        };
                    }
                    const body = {
                        model: input.model,
                        input: input.prompt,
                        generation_config: Object.keys(generationConfig).length ? generationConfig : undefined,
                        system_instruction: input.systemInstruction,
                    };
                    const res = await fetchFn(`${GEMINI_BASE}/interactions`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'x-goog-api-key': apiKey,
                        },
                        body: JSON.stringify(body),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini Interactions API HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    const payload = (await res.json());
                    if (payload.error?.message) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini error: ${payload.error.message}`);
                    }
                    const text = (payload.steps ?? [])
                        .flatMap((s) => s.content ?? [])
                        .filter((c) => c.type === 'text' || c.type === undefined)
                        .map((c) => c.text ?? '')
                        .join('\n')
                        .trim();
                    return {
                        id: payload.id,
                        status: payload.status,
                        model: payload.model,
                        text,
                        usage: payload.usage,
                    };
                },
            },
            {
                name: 'google_gemini_list_models',
                service: 'gemini',
                title: 'List Gemini Models',
                description: 'List Gemini API models visible to the API key with their display names and supported methods.',
                inputSchema: z.object({
                    pageSize: z.number().int().min(1).max(100).default(50),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = apiKeyOverride ?? ctx.apiKey;
                    if (!apiKey) {
                        throw new McpPlatformError('AUTH_REQUIRED', 'Gemini requires GOOGLE_GEMINI_API_KEY (or GOOGLE_API_KEY).');
                    }
                    const url = new URL(`${GEMINI_BASE}/models`);
                    url.searchParams.set('pageSize', String(input.pageSize));
                    const res = await fetchFn(url, {
                        headers: { 'x-goog-api-key': apiKey, accept: 'application/json' },
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini models API HTTP ${res.status}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    const payload = (await res.json());
                    return {
                        count: payload.models?.length ?? 0,
                        models: (payload.models ?? []).map((m) => ({
                            name: (m.name ?? '').replace(/^models\//, ''),
                            displayName: m.displayName,
                            description: m.description?.slice(0, 300),
                            inputTokenLimit: m.inputTokenLimit,
                            outputTokenLimit: m.outputTokenLimit,
                            supportedGenerationMethods: m.supportedGenerationMethods,
                        })),
                    };
                },
            },
            {
                name: 'google_gemini_embed',
                service: 'gemini',
                title: 'Embed Text (Gemini)',
                description: 'Generate a dense embedding vector for a text with an embedding model (default: text-embedding-004).',
                inputSchema: z.object({
                    content: z.string().min(1).max(30_000),
                    model: z.string().default('text-embedding-004'),
                    taskType: z
                        .enum(['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY', 'SEMANTIC_SIMILARITY', 'CLASSIFICATION', 'CLUSTERING', 'QUESTION_ANSWERING', 'FACT_VERIFICATION'])
                        .optional(),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = apiKeyOverride ?? ctx.apiKey;
                    if (!apiKey) {
                        throw new McpPlatformError('AUTH_REQUIRED', 'Gemini requires GOOGLE_GEMINI_API_KEY (or GOOGLE_API_KEY).');
                    }
                    const res = await fetchFn(`${GEMINI_BASE}/models/${encodeURIComponent(input.model)}:embedContent`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'x-goog-api-key': apiKey,
                        },
                        body: JSON.stringify({
                            model: `models/${input.model}`,
                            content: { parts: [{ text: input.content }] },
                            ...(input.taskType ? { taskType: input.taskType } : {}),
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini embed API HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    const payload = (await res.json());
                    return { model: input.model, dimensions: payload.embedding?.values?.length ?? 0, values: payload.embedding?.values };
                },
            },
        ],
    };
}
//# sourceMappingURL=gemini.js.map