import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import type { IntegrationModule } from '../types.js';

interface TranslateResponse {
  data?: {
    translations?: Array<{ translatedText?: string; detectedSourceLanguage?: string }>;
  };
  error?: { message?: string; status?: string };
}

/**
 * Google public web services: Cloud Translation, Programmable Search Engine
 * (Custom Search JSON API) and Google Books. All authenticate with API keys.
 */
export interface ServicesModuleOptions {
  fetchFn?: typeof fetch;
  /** Dedicated Programmable Search key; falls back to the shared GOOGLE_API_KEY when absent. */
  cseKey?: string;
}

export function createServicesModule(options: ServicesModuleOptions = {}): IntegrationModule {
  const fetchFn = options.fetchFn ?? fetch;
  const searchKey = options.cseKey;
  return {
    id: 'services:search',
    category: 'services',
    displayName: 'Google Services (Translate, Programmable Search, Books)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_translate_text',
        service: 'translate',
        title: 'Translate Text',
        description: 'Translate text between languages with Google Cloud Translation API v2 (API key auth). Auto-detects the source language when omitted.',
        inputSchema: z.object({
          text: z.string().min(1).max(5_000),
          targetLanguage: z.string().min(2).max(5).describe('Target ISO-639/BCP-47 code, e.g. en, ar, fr'),
          sourceLanguage: z.string().min(2).max(5).optional(),
          format: z.enum(['text', 'html']).default('text'),
        }),
        requiredScopes: [],
        // M-06: Cloud Translation v2 bills per character — spend under READ_ONLY is forbidden.
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'core',
        async handler(input, ctx) {
          if (!ctx.apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Translate requires GOOGLE_API_KEY.');
          }
          const res = await fetchFn('https://translation.googleapis.com/language/translate/v2', {
            redirect: 'error',
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': ctx.apiKey,
            },
            body: JSON.stringify({
              q: input.text,
              target: input.targetLanguage,
              source: input.sourceLanguage,
              format: input.format,
            }),
            signal: ctx.abortSignal,
          });
          if (!res.ok) {
            const detail = await res.text().catch(() => '');
            throw new McpPlatformError('UPSTREAM_ERROR', `Translate API HTTP ${res.status}: ${detail.slice(0, 300)}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const payload = (await res.json()) as TranslateResponse;
          const first = payload.data?.translations?.[0];
          return {
            translatedText: first?.translatedText ?? '',
            detectedSourceLanguage: first?.detectedSourceLanguage ?? input.sourceLanguage,
            targetLanguage: input.targetLanguage,
          };
        },
      },
      {
        name: 'google_translate_list_languages',
        service: 'translate',
        title: 'List Supported Languages',
        description: 'List languages supported by Google Cloud Translation API v2 (name + code).',
        inputSchema: z.object({}),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(_input, ctx) {
          if (!ctx.apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Translate requires GOOGLE_API_KEY.');
          }
          const url = new URL('https://translation.googleapis.com/language/translate/v2/languages');
          url.searchParams.set('target', 'en');
          const res = await fetchFn(url, {
            redirect: 'error', signal: ctx.abortSignal, headers: { 'X-Goog-Api-Key': ctx.apiKey } });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Translate languages HTTP ${res.status}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const payload = (await res.json()) as { data?: { languages?: Array<{ language?: string; name?: string }> } };
          return { languages: payload.data?.languages ?? [] };
        },
      },
      {
        name: 'google_customsearch_web_search',
        service: 'custom_search',
        title: 'Web Search (Programmable Search)',
        description: 'Search the web via Google Programmable Search Engine JSON API. Requires GOOGLE_CSE_CX (engine id) and GOOGLE_CSE_KEY or GOOGLE_API_KEY.',
        inputSchema: z.object({
          query: z.string().min(1).max(500),
          num: z.number().int().min(1).max(10).default(5),
          start: z.number().int().min(1).max(91).optional(),
          safe: z.enum(['active', 'off']).default('off'),
        }),
        requiredScopes: [],
        // M-06: Programmable Search bills beyond the free tier.
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'core',
        async handler(input, ctx) {
          const key = searchKey ?? ctx.apiKey;
          const cx = ctx.cseCx;
          if (!key || !cx) {
            throw new McpPlatformError(
              'AUTH_REQUIRED',
              'Programmable Search requires GOOGLE_CSE_CX (engine id) and GOOGLE_CSE_KEY/GOOGLE_API_KEY.',
            );
          }
          const url = new URL('https://customsearch.googleapis.com/customsearch/v1');
          url.searchParams.set('cx', cx);
          url.searchParams.set('q', input.query);
          url.searchParams.set('num', String(input.num));
          url.searchParams.set('safe', input.safe);
          if (input.start !== undefined) {
            url.searchParams.set('start', String(input.start));
          }
          const res = await fetchFn(url, {
            redirect: 'error', signal: ctx.abortSignal, headers: { 'X-Goog-Api-Key': key } });
          if (!res.ok) {
            const detail = await res.text().catch(() => '');
            throw new McpPlatformError('UPSTREAM_ERROR', `Custom Search HTTP ${res.status}: ${detail.slice(0, 300)}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const payload = (await res.json()) as {
            items?: Array<{ title?: string; link?: string; snippet?: string; displayLink?: string }>;
            searchInformation?: { totalResults?: string };
          };
          return {
            totalResults: payload.searchInformation?.totalResults,
            results: (payload.items ?? []).map((i) => ({
              title: i.title,
              link: i.link,
              snippet: i.snippet,
              displayLink: i.displayLink,
            })),
          };
        },
      },
      {
        name: 'google_books_search',
        service: 'books',
        title: 'Search Google Books',
        description: 'Search Google Books catalog by title/author/keywords (public, API-key friendly).',
        inputSchema: z.object({
          query: z.string().min(1).max(300),
          maxResults: z.number().int().min(1).max(40).default(10),
          startIndex: z.number().int().min(0).optional(),
      }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const url = new URL('https://www.googleapis.com/books/v1/volumes');
          url.searchParams.set('q', input.query);
          url.searchParams.set('maxResults', String(input.maxResults));
          if (input.startIndex !== undefined) {
            url.searchParams.set('startIndex', String(input.startIndex));
          }
          const res = await fetchFn(url, {
            redirect: 'error',
            signal: ctx.abortSignal,
            ...(ctx.apiKey ? { headers: { 'X-Goog-Api-Key': ctx.apiKey } } : {}),
          });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Books API HTTP ${res.status}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const payload = (await res.json()) as {
            totalItems?: number;
            items?: Array<{
              id?: string;
              volumeInfo?: {
                title?: string;
                authors?: string[];
                description?: string;
                publishedDate?: string;
                pageCount?: number;
                categories?: string[];
                averageRating?: number;
                language?: string;
                infoLink?: string;
              };
            }>;
          };
          return {
            totalItems: payload.totalItems,
            items: (payload.items ?? []).map((v) => ({
              id: v.id,
              title: v.volumeInfo?.title,
              authors: v.volumeInfo?.authors ?? [],
              publishedDate: v.volumeInfo?.publishedDate,
              description: v.volumeInfo?.description?.slice(0, 500),
              pageCount: v.volumeInfo?.pageCount,
              categories: v.volumeInfo?.categories ?? [],
              averageRating: v.volumeInfo?.averageRating,
              language: v.volumeInfo?.language,
              infoLink: v.volumeInfo?.infoLink,
            })),
          };
        },
      },
      {
        name: 'google_books_get_volume',
        service: 'books',
        title: 'Get Book Volume',
        description: 'Fetch detailed metadata for a single Google Books volume by ID.',
        inputSchema: z.object({
          volumeId: z.string().min(1),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(input.volumeId)}`);
          const res = await fetchFn(url, {
            redirect: 'error',
            signal: ctx.abortSignal,
            ...(ctx.apiKey ? { headers: { 'X-Goog-Api-Key': ctx.apiKey } } : {}),
          });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Books API HTTP ${res.status}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          return await res.json();
        },
      },
    ],
  };
}
