import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
/**
 * v0.4.0 Cloud AI module: Vertex AI streaming generation and embeddings
 * (publisher models), Cloud Vision annotation, Natural Language analysis,
 * Speech-to-Text and Text-to-Speech.
 */
export function createCloudAiModule(fetchFn = fetch) {
    return {
        id: 'cloud:ai',
        category: 'cloud',
        displayName: 'Cloud AI (Vertex AI streaming/embeddings, Vision, Natural Language, Speech, Text-to-Speech)',
        mode: 'hybrid',
        requiredScopes: [CLOUD_PLATFORM_RO],
        tools: [
            {
                name: 'google_vertex_generate_content_stream',
                service: 'cloud_vertex',
                title: 'Generate Content (Streaming) on Vertex AI',
                description: 'Run a Gemini model with streaming generation on Vertex AI. Chunks are consumed server-side and the aggregated response plus chunk/usage statistics are returned. Pass _stream: true to receive each generation chunk live as a notifications/message stream event.',
                inputSchema: z.object({
                    project: z.string().min(1),
                    region: z.string().default('us-central1'),
                    model: z.string().default('gemini-2.0-flash'),
                    prompt: z.string().min(1).max(200_000),
                    systemInstruction: z.string().max(20_000).optional(),
                    temperature: z.number().min(0).max(2).optional(),
                    maxOutputTokens: z.number().int().min(1).max(32_768).optional(),
                }),
                requiredScopes: [CLOUD_PLATFORM_RO],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                    const authClient = auth;
                    const token = (await authClient.getAccessToken?.())?.token;
                    if (!token) {
                        throw new McpPlatformError('AUTH_REQUIRED', 'Failed to obtain an OAuth access token for Vertex streaming.');
                    }
                    const parts = [{ text: input.prompt }];
                    const generationConfig = {};
                    if (input.temperature !== undefined)
                        generationConfig.temperature = input.temperature;
                    if (input.maxOutputTokens !== undefined)
                        generationConfig.maxOutputTokens = input.maxOutputTokens;
                    const url = new URL(`https://${input.region}-aiplatform.googleapis.com/v1/projects/${input.project}/locations/${input.region}/publishers/google/models/${input.model}:streamGenerateContent`);
                    url.searchParams.set('alt', 'sse');
                    const res = await fetchFn(url, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
                        body: JSON.stringify({
                            contents: [{ role: 'user', parts }],
                            ...(input.systemInstruction ? { systemInstruction: { parts: [{ text: input.systemInstruction }] } } : {}),
                            ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok || !res.body) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Vertex stream HTTP ${res.status}: ${detail.slice(0, 300)}`, {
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
                        ctx.notifyStreamChunk({ tool: 'google_vertex_generate_content_stream', index: streamed, delta, cumulativeChars });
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
                        .join('');
                    return { model: input.model, text, chunkCount: chunks.length, usageMetadata: chunks.at(-1)?.usageMetadata, stream: { chunksDelivered: streamed, characters: cumulativeChars } };
                },
            },
            {
                name: 'google_vertex_embed_text',
                service: 'cloud_vertex',
                title: 'Embed Text on Vertex AI',
                description: 'Generate embeddings for up to 16 texts with a Gemini embedding model (task type configurable).',
                inputSchema: z.object({
                    project: z.string().min(1),
                    region: z.string().default('us-central1'),
                    model: z.string().default('gemini-embedding-001'),
                    texts: z.array(z.string().min(1).max(8000)).min(1).max(16),
                    taskType: z
                        .enum(['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY', 'SEMANTIC_SIMILARITY', 'CLASSIFICATION', 'CLUSTERING', 'QUESTION_ANSWERING', 'FACT_VERIFICATION'])
                        .optional(),
                    outputDimensionality: z.number().int().min(1).max(3072).optional(),
                }),
                requiredScopes: [CLOUD_PLATFORM_RO],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                    const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                    const modelPath = `projects/${input.project}/locations/${input.region}/publishers/google/models/${input.model}`;
                    const responses = await Promise.all(input.texts.map((text) => aiplatform.projects.locations.publishers.models.embedContent({
                        model: modelPath,
                        requestBody: {
                            content: { parts: [{ text }] },
                            ...(input.taskType ? { embedContentConfig: { taskType: input.taskType } } : {}),
                            ...(input.outputDimensionality ? { embedContentConfig: { outputDimensionality: input.outputDimensionality, ...(input.taskType ? { taskType: input.taskType } : {}) } } : {}),
                        },
                    }, { signal: ctx.abortSignal }).then((res) => res.data)));
                    return {
                        model: input.model,
                        count: responses.length,
                        dimensions: responses[0]?.values?.length ?? 0,
                        embeddings: responses,
                    };
                },
            },
            {
                name: 'google_vision_annotate_image',
                service: 'cloud_vision',
                title: 'Annotate Image (Cloud Vision)',
                description: 'Analyse an image URL: labels, text detection (OCR), landmarks, logos, faces presence and safety properties.',
                inputSchema: z.object({
                    imageUrl: z.string().url().refine((u) => u.startsWith('https://'), 'Only https image URLs are accepted.'),
                    features: z
                        .array(z.enum(['LABEL_DETECTION', 'TEXT_DETECTION', 'DOCUMENT_TEXT_DETECTION', 'LANDMARK_DETECTION', 'LOGO_DETECTION', 'FACE_DETECTION', 'OBJECT_LOCALIZATION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES']))
                        .min(1)
                        .max(9)
                        .default(['LABEL_DETECTION', 'TEXT_DETECTION']),
                }),
                requiredScopes: ['https://www.googleapis.com/auth/cloud-vision'],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-vision']);
                    const vision = google.vision({ version: 'v1', auth: auth });
                    const res = await vision.images.annotate({
                        requestBody: {
                            requests: [
                                {
                                    image: { source: { imageUri: input.imageUrl } },
                                    features: input.features.map((type) => ({ type, maxResults: 20 })),
                                },
                            ],
                        },
                    }, { signal: ctx.abortSignal });
                    const response = (res.data.responses ?? [])[0] ?? {};
                    if (response.error) {
                        return { error: response.error };
                    }
                    return response;
                },
            },
            {
                name: 'google_language_analyze_sentiment',
                service: 'cloud_language',
                title: 'Analyze Sentiment (Natural Language)',
                description: 'Score document and sentence-level sentiment and magnitude for a text.',
                inputSchema: z.object({
                    text: z.string().min(1).max(100_000),
                    language: z.string().optional().describe('ISO 639-1 language code; omit for auto-detect.'),
                }),
                requiredScopes: ['https://www.googleapis.com/auth/cloud-language'],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-language']);
                    const language = google.language({ version: 'v1', auth: auth });
                    const res = await language.documents.analyzeSentiment({
                        requestBody: {
                            document: { type: 'PLAIN_TEXT', content: input.text, language: input.language },
                        },
                    }, { signal: ctx.abortSignal });
                    return res.data;
                },
            },
            {
                name: 'google_language_analyze_entities',
                service: 'cloud_language',
                title: 'Analyze Entities (Natural Language)',
                description: 'Extract entities (people, places, organisations, numbers...) with types, salience and Wikipedia metadata.',
                inputSchema: z.object({
                    text: z.string().min(1).max(100_000),
                    language: z.string().optional(),
                }),
                requiredScopes: ['https://www.googleapis.com/auth/cloud-language'],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-language']);
                    const language = google.language({ version: 'v1', auth: auth });
                    const res = await language.documents.analyzeEntities({
                        requestBody: {
                            document: { type: 'PLAIN_TEXT', content: input.text, language: input.language },
                        },
                    }, { signal: ctx.abortSignal });
                    return res.data;
                },
            },
            {
                name: 'google_speech_transcribe',
                service: 'cloud_speech',
                title: 'Transcribe Audio (Speech-to-Text)',
                description: 'Transcribe inline audio (base64, FLAC/WAV/MP3/OGG/WEBM up to 8 MB after decoding) with language hints.',
                inputSchema: z.object({
                    audioBase64: z.string().min(1).max(11_000_000).describe('Base64-encoded audio bytes (no data: prefix).'),
                    encoding: z.enum(['FLAC', 'LINEAR16', 'MP3', 'OGG_OPUS', 'WEBM_OPUS']).optional(),
                    sampleRateHertz: z.number().int().positive().optional(),
                    languageCode: z.string().default('en-US'),
                    alternativeLanguageCodes: z.array(z.string().min(2).max(8)).max(3).optional(),
                    enableWordTimeOffsets: z.boolean().default(false),
                }),
                requiredScopes: ['https://www.googleapis.com/auth/cloud-platform'],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-platform']);
                    const speech = google.speech({ version: 'v1', auth: auth });
                    const res = await speech.speech.recognize({
                        requestBody: {
                            config: {
                                languageCode: input.languageCode,
                                ...(input.encoding ? { encoding: input.encoding } : {}),
                                ...(input.sampleRateHertz ? { sampleRateHertz: input.sampleRateHertz } : {}),
                                ...(input.alternativeLanguageCodes ? { alternativeLanguageCodes: input.alternativeLanguageCodes } : {}),
                                enableWordTimeOffsets: input.enableWordTimeOffsets,
                            },
                            audio: { content: input.audioBase64 },
                        },
                    }, { signal: ctx.abortSignal });
                    return res.data;
                },
            },
            {
                name: 'google_tts_synthesize',
                service: 'cloud_tts',
                title: 'Synthesize Speech (Text-to-Speech)',
                description: 'Convert text to spoken audio; returns base64-encoded audio (LINEAR16/MP3/OGG_OPUS) plus voice info.',
                inputSchema: z.object({
                    text: z.string().min(1).max(5000),
                    languageCode: z.string().default('en-US'),
                    voiceName: z.string().optional().describe('Specific voice, e.g. en-US-Neural2-J; overrides languageCode selection.'),
                    audioEncoding: z.enum(['MP3', 'LINEAR16', 'OGG_OPUS']).default('MP3'),
                    speakingRate: z.number().min(0.25).max(4).optional(),
                    pitch: z.number().min(-20).max(20).optional(),
                }),
                requiredScopes: [CLOUD_PLATFORM],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                    const tts = google.texttospeech({ version: 'v1', auth: auth });
                    const res = await tts.text.synthesize({
                        requestBody: {
                            input: { text: input.text },
                            voice: input.voiceName
                                ? { languageCode: input.languageCode, name: input.voiceName }
                                : { languageCode: input.languageCode },
                            audioConfig: {
                                audioEncoding: input.audioEncoding,
                                ...(input.speakingRate !== undefined ? { speakingRate: input.speakingRate } : {}),
                                ...(input.pitch !== undefined ? { pitch: input.pitch } : {}),
                            },
                        },
                    }, { signal: ctx.abortSignal });
                    const data = res.data;
                    return {
                        audioEncoding: input.audioEncoding,
                        audioBase64: data.audioContent,
                        bytes: data.audioContent ? Math.floor((data.audioContent.length * 3) / 4) : 0,
                    };
                },
            },
        ],
    };
}
//# sourceMappingURL=cloud-ai.js.map