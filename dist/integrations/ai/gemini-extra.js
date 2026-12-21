import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
/**
 * v0.4.0 Gemini API expansion: server-streamed generation aggregated for MCP
 * tool responses, token counting, the Files API inventory, and image
 * generation with Gemini image models.
 */
export function createGeminiExtraModule(fetchFn = fetch, apiKeyOverride) {
    const resolveKey = (ctx) => {
        const apiKey = apiKeyOverride ?? ctx.apiKey;
        if (!apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Gemini requires GOOGLE_GEMINI_API_KEY (or GOOGLE_API_KEY).');
        }
        return apiKey;
    };
    return {
        id: 'ai:gemini-extras',
        category: 'ai',
        displayName: 'Gemini Extras (streaming, token counting, files, image generation)',
        mode: 'direct_rest',
        requiredScopes: [],
        tools: [
            {
                name: 'google_gemini_generate_stream',
                service: 'gemini',
                title: 'Generate Gemini Response (Streaming)',
                description: 'Generate text with streaming generation (alt=sse); the server consumes the chunk stream and returns the aggregated text plus chunk count and token usage. Pass _stream: true to receive each generation chunk live as a notifications/message stream event.',
                inputSchema: z.object({
                    prompt: z.string().min(1).max(200_000),
                    model: z.string().default('gemini-3.5-flash'),
                    systemInstruction: z.string().max(20_000).optional(),
                    temperature: z.number().min(0).max(2).optional(),
                    maxOutputTokens: z.number().int().min(1).max(65_536).optional(),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = resolveKey(ctx);
                    const generationConfig = {};
                    if (input.temperature !== undefined)
                        generationConfig['temperature'] = input.temperature;
                    if (input.maxOutputTokens !== undefined)
                        generationConfig['maxOutputTokens'] = input.maxOutputTokens;
                    const url = new URL(`${GEMINI_BASE}/models/${encodeURIComponent(input.model)}:streamGenerateContent`);
                    url.searchParams.set('alt', 'sse');
                    const res = await fetchFn(url, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
                        body: JSON.stringify({
                            contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
                            ...(input.systemInstruction ? { systemInstruction: { parts: [{ text: input.systemInstruction }] } } : {}),
                            ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok || !res.body) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini stream HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    const reader = res.body.getReader();
                    const decoder = new TextDecoder();
                    let buffer = '';
                    const chunks = [];
                    let streamed = 0;
                    let cumulativeChars = 0;
                    const emitChunk = (chunk) => {
                        const delta = (chunk.candidates ?? [])
                            .flatMap((c) => c.content?.parts ?? [])
                            .map((p) => p.text ?? '')
                            .join('');
                        if (!delta || !ctx.notifyStreamChunk)
                            return;
                        cumulativeChars += delta.length;
                        streamed += 1;
                        ctx.notifyStreamChunk({ tool: 'google_gemini_generate_stream', index: streamed, delta, cumulativeChars });
                    };
                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done)
                            break;
                        buffer += decoder.decode(value, { stream: true });
                        let sep = buffer.indexOf('\n');
                        while (sep >= 0) {
                            const line = buffer.slice(0, sep).trim();
                            buffer = buffer.slice(sep + 1);
                            if (line.startsWith('data:')) {
                                const json = line.slice(5).trim();
                                if (json && json !== '[DONE]') {
                                    try {
                                        const parsed = JSON.parse(json);
                                        chunks.push(parsed);
                                        emitChunk(parsed);
                                    }
                                    catch {
                                        // ignore malformed keep-alive lines
                                    }
                                }
                            }
                            sep = buffer.indexOf('\n');
                        }
                    }
                    const text = chunks
                        .flatMap((c) => c.candidates ?? [])
                        .flatMap((c) => c.content?.parts ?? [])
                        .map((p) => p.text ?? '')
                        .join('')
                        .trim();
                    const finishReason = (chunks.at(-1)?.candidates ?? [])[0]?.finishReason;
                    return {
                        model: input.model,
                        text,
                        chunkCount: chunks.length,
                        finishReason,
                        usageMetadata: chunks.at(-1)?.usageMetadata,
                        stream: { chunksDelivered: streamed, characters: cumulativeChars },
                    };
                },
            },
            {
                name: 'google_gemini_count_tokens',
                service: 'gemini',
                title: 'Count Tokens (Gemini)',
                description: 'Count input tokens for a prompt against a model (useful before choosing models or truncating text).',
                inputSchema: z.object({
                    prompt: z.string().min(1).max(200_000),
                    model: z.string().default('gemini-3.5-flash'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = resolveKey(ctx);
                    const res = await fetchFn(`${GEMINI_BASE}/models/${encodeURIComponent(input.model)}:countTokens`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
                        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: input.prompt }] }] }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini countTokens HTTP ${res.status}: ${detail.slice(0, 300)}`);
                    }
                    const payload = (await res.json());
                    return { model: input.model, totalTokens: payload.totalTokens };
                },
            },
            {
                name: 'google_gemini_list_files',
                service: 'gemini',
                title: 'List Gemini Files',
                description: 'List files uploaded through the Gemini Files API (name, mime type, size, expiration).',
                inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(25) }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = resolveKey(ctx);
                    const url = new URL(`${GEMINI_BASE}/files`);
                    url.searchParams.set('pageSize', String(input.pageSize));
                    const res = await fetchFn(url, { headers: { 'x-goog-api-key': apiKey }, signal: ctx.abortSignal });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini files API HTTP ${res.status}`);
                    }
                    const payload = (await res.json());
                    return { files: payload.files ?? [], nextPageToken: payload.nextPageToken };
                },
            },
            {
                name: 'google_gemini_get_file',
                service: 'gemini',
                title: 'Get Gemini File',
                description: 'Get one Files API file\u0027s metadata (uri, state, error details).',
                inputSchema: z.object({ fileUri: z.string().regex(/^files\//).describe('File name like files/abc-123.') }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = resolveKey(ctx);
                    const res = await fetchFn(`${GEMINI_BASE}/${input.fileUri}`, {
                        headers: { 'x-goog-api-key': apiKey },
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini file API HTTP ${res.status}`);
                    }
                    return (await res.json());
                },
            },
            {
                name: 'google_gemini_generate_image',
                service: 'gemini',
                title: 'Generate Image (Gemini)',
                description: 'Generate or edit an image with a Gemini image-capable model (e.g. gemini-2.5-flash-image). Returns inline base64 image data with its mime type.',
                inputSchema: z.object({
                    prompt: z.string().min(1).max(10_000),
                    model: z.string().default('gemini-2.5-flash-image').describe('Image-capable model id.'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = resolveKey(ctx);
                    const res = await fetchFn(`${GEMINI_BASE}/models/${encodeURIComponent(input.model)}:generateContent`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
                        body: JSON.stringify({
                            contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
                            generationConfig: { responseModalities: ['IMAGE'] },
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Gemini image HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    const payload = (await res.json());
                    const image = (payload.candidates ?? []).flatMap((c) => c.content?.parts ?? []).find((p) => p.inlineData?.data);
                    if (!image?.inlineData?.data) {
                        return { generated: false, note: 'The model returned no inline image data (possibly blocked by safety filters).' };
                    }
                    return {
                        generated: true,
                        mimeType: image.inlineData.mimeType ?? 'image/png',
                        bytes: Math.floor((image.inlineData.data.length * 3) / 4),
                        imageBase64: image.inlineData.data,
                    };
                },
            },
        ],
    };
}
//# sourceMappingURL=gemini-extra.js.map