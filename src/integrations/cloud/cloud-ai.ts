import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { mintAccessToken } from '../../auth/access-token.js';
import { consumeSseChunks, type SseChunk } from '../ai/sse.js';
import type { GoogleAuthClient, IntegrationModule } from '../types.js';
import { cachedGoogleClient } from '../google-clients.js';
import { readTextCapped } from '../rest-helpers.js';

const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';

/** GCP location / region ids (e.g. us-central1, global, asia-southeast1). */
const GCP_REGION_PATTERN = /^[a-z0-9-]{2,32}$/;
/** GCP project ids (lowercase, digits, hyphens) and numeric project numbers. */
const GCP_PROJECT_PATTERN = /^[a-z0-9][a-z0-9-]{4,62}$/;
/** Publisher model ids on Vertex (e.g. gemini-2.0-flash, textembedding-004). */
const VERTEX_MODEL_PATTERN = /^[A-Za-z0-9._-]{3,128}$/;

/**
 * Validate Vertex AI URL inputs against strict character allowlists so nothing
 * can be interpolated into the request URL that would redirect the hostname
 * (SSRF / bearer exfiltration to attacker-controlled hosts).
 */
export function assertSafeVertexInputs(region: string, project: string, model: string): void {
  if (!GCP_REGION_PATTERN.test(region)) {
    throw new McpPlatformError('INVALID_ARGUMENT', `region "${region}" must match ${GCP_REGION_PATTERN} (e.g. us-central1).`);
  }
  if (!GCP_PROJECT_PATTERN.test(project)) {
    throw new McpPlatformError('INVALID_ARGUMENT', `project "${project}" must be a GCP project id or numeric project number ([a-z0-9-]).`);
  }
  if (!VERTEX_MODEL_PATTERN.test(model)) {
    throw new McpPlatformError('INVALID_ARGUMENT', `model "${model}" must match ${VERTEX_MODEL_PATTERN}.`);
  }
}

/**
 * v0.4.0 Cloud AI module: Vertex AI streaming generation and embeddings
 * (publisher models), Cloud Vision annotation, Natural Language analysis,
 * Speech-to-Text and Text-to-Speech.
 */
export function createCloudAiModule(fetchFn: typeof fetch = fetch): IntegrationModule {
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
      description:
        'Run a Gemini model with streaming generation on Vertex AI. Chunks are consumed server-side and the aggregated response plus chunk/usage statistics are returned. Pass _stream: true to receive each generation chunk live as a notifications/message stream event.',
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        assertSafeVertexInputs(input.region, input.project, input.model); // SSRF guard before any auth
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
        // H-01: GoogleAuth.getAccessToken() returns a bare string, OAuth2Client
        // returns { token } — mintAccessToken accepts both.
        const token = await mintAccessToken(
          auth as GoogleAuthClient,
          'Failed to obtain an OAuth access token for Vertex streaming.',
        );
        const parts: Record<string, unknown>[] = [{ text: input.prompt }];
        const generationConfig: Record<string, unknown> = {};
        if (input.temperature !== undefined) generationConfig.temperature = input.temperature;
        if (input.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = input.maxOutputTokens;
        const url = new URL(
          `https://${input.region}-aiplatform.googleapis.com/v1/projects/${input.project}/locations/${input.region}/publishers/google/models/${encodeURIComponent(input.model)}:streamGenerateContent`,
        );
        // Origin assertion: the constructed URL must land on the regional
        // aiplatform.googleapis.com host — anything else is an SSRF attempt.
        if (url.protocol !== 'https:' || url.hostname !== `${input.region}-aiplatform.googleapis.com`) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'Constructed Vertex AI URL failed the *.googleapis.com origin assertion.');
        }
        url.searchParams.set('alt', 'sse');
        const res = await fetchFn(url, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            ...(input.systemInstruction ? { systemInstruction: { parts: [{ text: input.systemInstruction }] } } : {}),
            ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
          }),
          signal: ctx.abortSignal,
        });
        if (!res.ok || !res.body) {
          const detail = await readTextCapped(res, 8 * 1024).catch(() => '');
          throw new McpPlatformError('UPSTREAM_ERROR', `Vertex stream HTTP ${res.status}: ${detail.slice(0, 300)}`, {
            retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
          });
        }
        let streamed = 0;
        let cumulativeChars = 0;
        const emitChunk = (chunk: SseChunk): void => {
          const delta = (chunk.candidates ?? [])
            .flatMap((c) => c.content?.parts ?? [])
            .map((p) => p.text ?? '')
            .join('');
          if (!delta || !ctx.notifyStreamChunk) return;
          cumulativeChars += delta.length;
          streamed += 1;
          ctx.notifyStreamChunk({ tool: 'google_vertex_generate_content_stream', index: streamed, delta, cumulativeChars });
        };
        const chunks = await consumeSseChunks(res.body, emitChunk);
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        assertSafeVertexInputs(input.region, input.project, input.model);
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
        const aiplatform = cachedGoogleClient('aiplatform', 'v1', auth);
        const modelPath = `projects/${input.project}/locations/${input.region}/publishers/google/models/${input.model}`;
        // M-15: build the config object once (the previous double spread was
        // dead whenever outputDimensionality was supplied).
        const embedContentConfig = {
          ...(input.taskType ? { taskType: input.taskType } : {}),
          ...(input.outputDimensionality !== undefined ? { outputDimensionality: input.outputDimensionality } : {}),
        };
        const responses = await Promise.all(
          input.texts.map((text: string) =>
            aiplatform.projects.locations.publishers.models.embedContent(
              {
                model: modelPath,
                requestBody: {
                  content: { parts: [{ text }] },
                  ...(Object.keys(embedContentConfig).length ? { embedContentConfig } : {}),
                },
              },
              { signal: ctx.abortSignal },
            ).then((res) => res.data as { embedding?: { values?: number[] } }),
          ),
        );
        // H-05: the response field is `embedding.values`, not top-level `values`.
        const vectors = responses.map((r) => r.embedding?.values ?? []);
        return {
          model: input.model,
          count: vectors.length,
          dimensions: vectors[0]?.length ?? 0,
          embeddings: vectors,
        };
      },
    },
    {
      name: 'google_vision_annotate_image',
      service: 'cloud_vision',
      title: 'Annotate Image (Cloud Vision)',
      description: 'Analyse an image URL: labels, text detection (OCR), landmarks, logos, faces presence and safety properties.',
      inputSchema: z.object({
        // M-13: Google fetches imageUri itself. Restrict it to Google-hosted
        // object stores so a caller cannot make Google fetch arbitrary URLs.
        imageUrl: z
          .string()
          .url()
          .refine(
            (u) => {
              try {
                const url = new URL(u);
                return (
                  url.protocol === 'https:' &&
                  (url.hostname === 'storage.googleapis.com' || url.hostname.endsWith('.googleusercontent.com'))
                );
              } catch {
                return false;
              }
            },
            'imageUrl must be an https:// URL on storage.googleapis.com or *.googleusercontent.com (Google fetches the image on your behalf).',
          ),
        features: z
          .array(z.enum(['LABEL_DETECTION', 'TEXT_DETECTION', 'DOCUMENT_TEXT_DETECTION', 'LANDMARK_DETECTION', 'LOGO_DETECTION', 'FACE_DETECTION', 'OBJECT_LOCALIZATION', 'SAFE_SEARCH_DETECTION', 'IMAGE_PROPERTIES']))
          .min(1)
          .max(9)
          .default(['LABEL_DETECTION', 'TEXT_DETECTION']),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/cloud-vision'],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-vision']);
        const vision = cachedGoogleClient('vision', 'v1', auth);
        const res = await vision.images.annotate(
          {
            requestBody: {
              requests: [
                {
                  image: { source: { imageUri: input.imageUrl } },
                  features: input.features.map((type: string) => ({ type, maxResults: 20 })),
                },
              ],
            },
          },
          { signal: ctx.abortSignal },
        );
        const response = (res.data.responses ?? [])[0] ?? {};
        if (response.error) {
          throw new McpPlatformError('UPSTREAM_ERROR', `Vision API error: ${JSON.stringify(response.error).slice(0, 300)}`);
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-language']);
        const language = cachedGoogleClient('language', 'v1', auth);
        const res = await language.documents.analyzeSentiment(
          {
            requestBody: {
              document: { type: 'PLAIN_TEXT', content: input.text, language: input.language },
            },
          },
          { signal: ctx.abortSignal },
        );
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-language']);
        const language = cachedGoogleClient('language', 'v1', auth);
        const res = await language.documents.analyzeEntities(
          {
            requestBody: {
              document: { type: 'PLAIN_TEXT', content: input.text, language: input.language },
            },
          },
          { signal: ctx.abortSignal },
        );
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-platform']);
        const speech = cachedGoogleClient('speech', 'v1', auth);
        const res = await speech.speech.recognize(
          {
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
          },
          { signal: ctx.abortSignal },
        );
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
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const tts = cachedGoogleClient('texttospeech', 'v1', auth);
        const res = await tts.text.synthesize(
          {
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
          },
          { signal: ctx.abortSignal },
        );
        const data = res.data as { audioContent?: string };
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
