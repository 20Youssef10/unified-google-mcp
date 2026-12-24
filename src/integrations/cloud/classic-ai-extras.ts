import { z } from 'zod';
import { bearerHeaders, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P2 #14 — Classic + premium AI extras.
 *
 * Fills the async/batch/document paths missing from the existing AI modules:
 * Translation v3 batch/document/detect, Vision asyncBatchAnnotate + files.annotate,
 * Speech longrunningrecognize + operation poll, TTS voices.list + long audio,
 * and Natural Language v2 classify/moderate/syntax. All shapes verified against
 * live Discovery documents fetched 2026-12-21 (5 APIs).
 *
 * Scope note: every method accepts only write-capable scopes
 * (`cloud-platform`, `cloud-translation`, `cloud-vision`, `cloud-language`),
 * so all tools are `write` (billable where noted) and none is in READ_ONLY.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const TRANSLATE = 'https://translation.googleapis.com/v3';
const VISION = 'https://vision.googleapis.com/v1';
const SPEECH = 'https://speech.googleapis.com/v1';
const TTS = 'https://texttospeech.googleapis.com/v1';
const LANGUAGE = 'https://language.googleapis.com/v2';

export const classicAiExtrasModule: IntegrationModule = {
  id: 'cloud:classic-ai-extras',
  category: 'cloud',
  displayName: 'Classic AI Extras (Translation v3, Vision async, Speech LRO, TTS voices, NL classify/moderate/syntax)',
  mode: 'direct_rest',
  requiredScopes: [CLOUD_PLATFORM],
  tools: [
    // --- Translation v3 -------------------------------------------------------
    {
      name: 'google_translate_batch_translate_text',
      service: 'translate',
      title: 'Batch Translate Text',
      description: 'Submit an asynchronous GCS-to-GCS batch translation (translate.batchTranslateText). Billable, long-running.',
      inputSchema: z.object({
        parent: z.string().min(1).describe('projects/{p}/locations/global.'),
        sourceLanguageCode: z.string().min(2),
        targetLanguageCodes: z.array(z.string().min(2)).min(1),
        inputGcsUri: z.string().min(1), outputGcsUri: z.string().min(1),
        mimeType: z.string().default('text/plain'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          sourceLanguageCode: input.sourceLanguageCode,
          targetLanguageCodes: input.targetLanguageCodes,
          inputConfigs: [{ gcsSource: { inputUri: input.inputGcsUri }, mimeType: input.mimeType }],
          outputConfig: { gcsDestination: { outputUriPrefix: input.outputGcsUri } },
        };
        return await restCall(`${TRANSLATE}/${resourcePath(input.parent, 'parent')}:batchTranslateText`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_translate_batch_translate_text', fetchFn);
      },
    },
    {
      name: 'google_translate_document',
      service: 'translate',
      title: 'Translate Document',
      description: 'Translate a document (PDF/DOCX/etc.) via Translation v3 (translate.translateDocument). Billable, long-running.',
      inputSchema: z.object({
        parent: z.string().min(1), sourceLanguageCode: z.string().optional(), targetLanguageCode: z.string().min(2),
        gcsSourceUri: z.string().min(1), gcsDestinationUri: z.string().min(1),
        sourceMimeType: z.string().default('application/pdf'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          ...(input.sourceLanguageCode ? { sourceLanguageCode: input.sourceLanguageCode } : {}),
          targetLanguageCode: input.targetLanguageCode,
          documentInputConfig: { gcsSource: { uri: input.gcsSourceUri }, mimeType: input.sourceMimeType },
          documentOutputConfig: { gcsDestination: { uri: input.gcsDestinationUri } },
        };
        return await restCall(`${TRANSLATE}/${resourcePath(input.parent, 'parent')}:translateDocument`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_translate_document', fetchFn);
      },
    },
    {
      name: 'google_translate_detect_language',
      service: 'translate',
      title: 'Detect Language (v3)',
      description: 'Detect the language of a string (translate.detectLanguage).',
      inputSchema: z.object({ parent: z.string().min(1), content: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${TRANSLATE}/${resourcePath(input.parent, 'parent')}:detectLanguage`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ content: input.content }) }, ctx, 'google_translate_detect_language', fetchFn);
      },
    },
    {
      name: 'google_translate_list_supported_languages_v3',
      service: 'translate',
      title: 'List Supported Languages (v3)',
      description: 'List languages supported by Translation v3 (translate.getSupportedLanguages).',
      inputSchema: z.object({ parent: z.string().min(1), displayLanguageCode: z.string().optional(), model: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(TRANSLATE, `/${resourcePath(input.parent, 'parent')}/supportedLanguages`, { displayLanguageCode: input.displayLanguageCode, model: input.model });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_translate_list_supported_languages_v3', fetchFn);
      },
    },
    // --- Vision ---------------------------------------------------------------
    {
      name: 'google_vision_async_batch_annotate',
      service: 'vision',
      title: 'Async Batch Annotate Images',
      description: 'Run async image annotation to GCS output (vision.images.asyncBatchAnnotate). Billable, long-running.',
      inputSchema: z.object({ requests: z.array(z.object({ image: z.record(z.string(), z.unknown()), features: z.array(z.object({ type: z.string(), maxResults: z.number().int().optional() })).min(1) })).min(1).max(50), outputGcsUriPrefix: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { requests: input.requests, outputConfig: { gcsDestination: { uri: input.outputGcsUriPrefix }, batchSize: 20 } };
        return await restCall(`${VISION}/images:asyncBatchAnnotate`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_vision_async_batch_annotate', fetchFn);
      },
    },
    {
      name: 'google_vision_annotate_file',
      service: 'vision',
      title: 'Annotate GCS File',
      description: 'Annotate an image stored in Cloud Storage (vision.files.annotate).',
      inputSchema: z.object({ gcsUri: z.string().min(1), features: z.array(z.object({ type: z.string(), maxResults: z.number().int().optional() })).min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { requests: [{ image: { source: { gcsImageUri: input.gcsUri } }, features: input.features }] };
        return await restCall(`${VISION}/files:annotate`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_vision_annotate_file', fetchFn);
      },
    },
    // --- Speech ---------------------------------------------------------------
    {
      name: 'google_speech_long_running_transcribe',
      service: 'speech',
      title: 'Long-Running Speech Transcription',
      description: 'Transcribe audio longer than 1 minute from Cloud Storage (speech.longrunningrecognize). Returns an operation.',
      inputSchema: z.object({
        gcsUri: z.string().min(1), encoding: z.string().optional(), sampleRateHertz: z.number().int().optional(),
        languageCode: z.string().default('en-US'), enableAutomaticPunctuation: z.boolean().default(false),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const config: Record<string, unknown> = { languageCode: input.languageCode, enableAutomaticPunctuation: input.enableAutomaticPunctuation };
        if (input.encoding) config.encoding = input.encoding;
        if (input.sampleRateHertz) config.sampleRateHertz = input.sampleRateHertz;
        const body = { config, audio: { uri: input.gcsUri } };
        return await restCall(`${SPEECH}/speech:longrunningrecognize`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_speech_long_running_transcribe', fetchFn);
      },
    },
    {
      name: 'google_speech_get_operation',
      service: 'speech',
      title: 'Get Speech Operation',
      description: 'Poll a long-running Speech recognition operation (speech.operations.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${SPEECH}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_speech_get_operation', fetchFn);
      },
    },
    // --- Text-to-Speech -------------------------------------------------------
    {
      name: 'google_tts_list_voices',
      service: 'tts',
      title: 'List TTS Voices',
      description: 'Discover available Text-to-Speech voices and language codes (texttospeech.voices.list).',
      inputSchema: z.object({ languageCode: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(TTS, '/voices', { languageCode: input.languageCode });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_tts_list_voices', fetchFn);
      },
    },
    {
      name: 'google_tts_synthesize_long_audio',
      service: 'tts',
      title: 'Synthesize Long Audio to GCS',
      description: 'Synthesize long-form audio into Cloud Storage (texttospeech.projects.locations.synthesizeLongAudio). Billable, long-running.',
      inputSchema: z.object({
        parent: z.string().min(1).describe('projects/{p}/locations/{l}.'),
        text: z.string().min(1), languageCode: z.string().default('en-US'), voiceName: z.string().optional(),
        gcsOutputUri: z.string().min(1),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          input: { text: input.text },
          voice: { languageCode: input.languageCode, ...(input.voiceName ? { name: input.voiceName } : {}) },
          audioConfig: { audioEncoding: 'MP3' },
          outputConfig: { gcsUri: input.gcsOutputUri },
        };
        return await restCall(`${TTS}/${resourcePath(input.parent, 'parent')}:synthesizeLongAudio`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_tts_synthesize_long_audio', fetchFn);
      },
    },
    // --- Natural Language v2 --------------------------------------------------
    {
      name: 'google_language_classify_text',
      service: 'language',
      title: 'Classify Text',
      description: 'Classify text into content categories (language.documents.classifyText).',
      inputSchema: z.object({ content: z.string().min(1), languageCode: z.string().default('en-US') }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { document: { type: 'PLAIN_TEXT', languageCode: input.languageCode, content: input.content } };
        return await restCall(`${LANGUAGE}/documents:classifyText`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_language_classify_text', fetchFn);
      },
    },
    {
      name: 'google_language_moderate_text',
      service: 'language',
      title: 'Moderate Text',
      description: 'Detect harmful/toxic content categories (language.documents.moderateText).',
      inputSchema: z.object({ content: z.string().min(1), languageCode: z.string().default('en-US') }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { document: { type: 'PLAIN_TEXT', languageCode: input.languageCode, content: input.content } };
        return await restCall(`${LANGUAGE}/documents:moderateText`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_language_moderate_text', fetchFn);
      },
    },
    {
      name: 'google_language_analyze_syntax',
      service: 'language',
      title: 'Analyze Syntax',
      description: 'Extract token syntax/dependency parse via language.documents.annotateText with syntax feature.',
      inputSchema: z.object({ content: z.string().min(1), languageCode: z.string().default('en-US') }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          document: { type: 'PLAIN_TEXT', languageCode: input.languageCode, content: input.content },
          features: { extractSyntax: true },
        };
        return await restCall(`${LANGUAGE}/documents:annotateText`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_language_analyze_syntax', fetchFn);
      },
    },
  ],
};
