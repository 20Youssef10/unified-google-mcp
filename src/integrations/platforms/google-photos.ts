import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { readTextCapped, statusToCode } from '../rest-helpers.js';
import type { AnyToolDefinition } from '../types.js';
import { PHOTOS_APPEND, PHOTOS_APP_READ, PHOTOS_PICKER, oauthHeaders, requestJson, tool } from './platform-helpers.js';

/** Google Photos Picker and Photos Library tools (app-created content only for Library). */
export function createPhotosPickerTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
      // ---------- Google Photos Picker API ----------
      tool((f) => ({
        name: 'google_photos_picker_create_session',
        service: 'photos_picker',
        title: 'Create Google Photos Picker Session',
        description: '[write] Create a Google Photos Picker session so the user can select specific photos/videos (user OAuth only, scope photospicker.mediaitems.readonly; service accounts are not supported).',
        inputSchema: z.object({
          pickingConfig: z.object({
            appName: z.string().min(1).max(100),
            maxSelectedMediaItems: z.number().int().min(1).max(10_000).optional(),
            allowMultipleMediaItems: z.boolean().optional(),
          }),
        }),
        requiredScopes: [PHOTOS_PICKER],
        riskLevel: 'write',
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            'https://photospicker.googleapis.com/v1/sessions',
            {
              method: 'POST',
              headers: await oauthHeaders(ctx, [PHOTOS_PICKER], 'google_photos_picker_create_session'),
              body: JSON.stringify(input.pickingConfig),
            },
            ctx,
            'google_photos_picker_create_session',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_picker_get_session',
        service: 'photos_picker',
        title: 'Get Google Photos Picker Session',
        description: '[read] Retrieve a Google Photos Picker session by ID (user OAuth only).',
        inputSchema: z.object({ sessionId: z.string().min(1).max(200) }),
        requiredScopes: [PHOTOS_PICKER],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(input.sessionId)}`,
            { method: 'GET', headers: await oauthHeaders(ctx, [PHOTOS_PICKER], 'google_photos_picker_get_session') },
            ctx,
            'google_photos_picker_get_session',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_picker_delete_session',
        service: 'photos_picker',
        title: 'Delete Google Photos Picker Session',
        description: '[destructive] Permanently delete a Google Photos Picker session (requires _confirm: true).',
        inputSchema: z.object({ sessionId: z.string().min(1).max(200) }),
        requiredScopes: [PHOTOS_PICKER],
        riskLevel: 'destructive',
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(input.sessionId)}`,
            { method: 'DELETE', headers: await oauthHeaders(ctx, [PHOTOS_PICKER], 'google_photos_picker_delete_session') },
            ctx,
            'google_photos_picker_delete_session',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_picker_list_media_items',
        service: 'photos_picker',
        title: 'List Picked Google Photos Media Items',
        description: '[read] List media items the user selected in a Google Photos Picker session; use the returned baseUrl with the session OAuth token to fetch bytes.',
        inputSchema: z.object({
          sessionId: z.string().min(1).max(200),
          pageSize: z.number().int().min(1).max(100).default(50),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [PHOTOS_PICKER],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL('https://photospicker.googleapis.com/v1/mediaItems');
          url.searchParams.set('sessionId', input.sessionId);
          url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(
            url,
            { method: 'GET', headers: await oauthHeaders(ctx, [PHOTOS_PICKER], 'google_photos_picker_list_media_items') },
            ctx,
            'google_photos_picker_list_media_items',
            f,
          );
        },
      }), fetchImpl),
  ];
}

export function createPhotosLibraryTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
      // ---------- Google Photos Library API (app-created content only) ----------
      tool((f) => ({
        name: 'google_photos_library_upload_bytes',
        service: 'photos_library',
        title: 'Upload Media Bytes to Google Photos',
        description: '[write] Upload base64-encoded photo/video bytes to photoslibrary.googleapis.com/v1/uploads (raw upload protocol) and return an upload token. Requires photoslibrary.appendonly scope (post-March-2025 scope model). Max 20 MB per call; upload tokens expire after one day.',
        inputSchema: z.object({
          base64Data: z.string().min(1).max(28_000_000).describe('Base64-encoded media bytes (decoded size capped at 20 MB).'),
          contentType: z.string().regex(/^(image|video)\/[a-zA-Z0-9.+-]+$/).describe('MIME type, e.g. image/jpeg, video/mp4.'),
          fileName: z.string().min(1).max(255).optional(),
        }),
        requiredScopes: [PHOTOS_APPEND],
        riskLevel: 'write',
        tier: 'extended',
        async handler(input, ctx) {
          const bytes = Buffer.from(input.base64Data, 'base64');
          if (bytes.byteLength === 0 || bytes.byteLength > 20 * 1024 * 1024) {
            throw new McpPlatformError('INVALID_ARGUMENT', 'Decoded media size must be between 1 byte and 20 MB.');
          }
          const headers = await oauthHeaders(ctx, [PHOTOS_APPEND], 'google_photos_library_upload_bytes', {
            'content-type': 'application/octet-stream',
            'x-goog-upload-protocol': 'raw',
            'x-goog-upload-content-type': input.contentType,
          });
          if (input.fileName) headers['x-goog-upload-file-name'] = input.fileName;
          const res = await f('https://photoslibrary.googleapis.com/v1/uploads', {
            method: 'POST',
            redirect: 'error',
            signal: ctx.abortSignal,
            headers,
            body: bytes,
          });
          if (!res.ok) {
            const detail = (await readTextCapped(res, 8 * 1024).catch(() => '')).slice(0, 200);
            throw new McpPlatformError(statusToCode(res.status), `Photos upload HTTP ${res.status}: ${detail}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const token = (await readTextCapped(res, 64 * 1024)).trim();
          return { uploadToken: token, bytes: bytes.byteLength, note: 'Pass uploadToken to google_photos_library_create_media_items within 24 hours.' };
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_library_create_media_items',
        service: 'photos_library',
        title: 'Create Google Photos Media Items from Upload Tokens',
        description: '[write] Create 1–50 media items in the user library (and optionally an app-created album) via mediaItems:batchCreate. Returns per-item statuses (207 partial failures are reported per item, not thrown).',
        inputSchema: z.object({
          albumId: z.string().min(1).optional(),
          items: z.array(z.object({
            uploadToken: z.string().min(1),
            fileName: z.string().min(1).max(255).optional(),
            description: z.string().min(1).max(999).optional(),
          })).min(1).max(50),
        }),
        requiredScopes: [PHOTOS_APPEND],
        riskLevel: 'write',
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            'https://photoslibrary.googleapis.com/v1/mediaItems:batchCreate',
            {
              method: 'POST',
              headers: await oauthHeaders(ctx, [PHOTOS_APPEND], 'google_photos_library_create_media_items'),
              body: JSON.stringify({
                newMediaItems: input.items.map((i: { uploadToken: string; fileName?: string; description?: string }) => ({
                  simpleMediaItem: { uploadToken: i.uploadToken, ...(i.fileName ? { fileName: i.fileName } : {}) },
                  ...(i.description ? { description: i.description } : {}),
                })),
                ...(input.albumId ? { albumId: input.albumId } : {}),
              }),
            },
            ctx,
            'google_photos_library_create_media_items',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_library_create_album',
        service: 'photos_library',
        title: 'Create App-owned Google Photos Album',
        description: '[write] Create an album owned by this OAuth client via POST /v1/albums (requires photoslibrary.appendonly). Only albums created by your app can later receive media items from this integration.',
        inputSchema: z.object({ title: z.string().min(1).max(500) }),
        requiredScopes: [PHOTOS_APPEND],
        riskLevel: 'write',
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            'https://photoslibrary.googleapis.com/v1/albums',
            {
              method: 'POST',
              headers: await oauthHeaders(ctx, [PHOTOS_APPEND], 'google_photos_library_create_album'),
              body: JSON.stringify({ album: { title: input.title } }),
            },
            ctx,
            'google_photos_library_create_album',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_library_list_albums',
        service: 'photos_library',
        title: 'List App-created Google Photos Albums',
        description: '[read] List albums created by this app via photoslibrary.readonly.appcreateddata (cannot read the full library since March 2025; use Google Photos Picker tools for user-selected photos).',
        inputSchema: z.object({
          pageSize: z.number().int().min(1).max(50).default(50),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [PHOTOS_APP_READ],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL('https://photoslibrary.googleapis.com/v1/albums');
          url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [PHOTOS_APP_READ], 'google_photos_library_list_albums') }, ctx, 'google_photos_library_list_albums', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_photos_library_get_media_item',
        service: 'photos_library',
        title: 'Get App-created Google Photos Media Item',
        description: '[read] Retrieve metadata for a media item created by this app (photoslibrary.readonly.appcreateddata scope).',
        inputSchema: z.object({ mediaItemId: z.string().min(1).max(200) }),
        requiredScopes: [PHOTOS_APP_READ],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          return requestJson(
            `https://photoslibrary.googleapis.com/v1/mediaItems/${encodeURIComponent(input.mediaItemId)}`,
            { method: 'GET', headers: await oauthHeaders(ctx, [PHOTOS_APP_READ], 'google_photos_library_get_media_item') },
            ctx,
            'google_photos_library_get_media_item',
            f,
          );
        },
      }), fetchImpl),
  ];
}
