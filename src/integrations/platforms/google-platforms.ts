import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { headersToRecord, mintAccessToken } from '../../auth/access-token.js';
import { readTextCapped, statusToCode } from '../rest-helpers.js';
import type { ExecutionContext, IntegrationModule, ToolDefinition } from '../types.js';

/**
 * Curated adapters for Google platforms that are NOT in the Discovery Directory
 * (or whose Discovery surface is insufficient), as catalogued in
 * `docs/review/Missing Google Apis And Services.md`:
 *   - Google Photos Picker API (user OAuth only; replaces removed library scopes)
 *   - Maps Platform: Route Optimization, Aerial View, Map Tiles, Static Maps,
 *     Street View Static, Isochrones
 *   - Cloud: Model Armor, Cloud Quotas
 *   - Google Ads API v26 (GAQL reporting)
 *
 * All requests use fixed https://*.googleapis.com / maps.googleapis.com hosts,
 * fixed least-privilege scopes, `redirect: 'error'`, caller abort signals and
 * capped response bodies. No caller-controlled host or OAuth scope is accepted.
 */

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const PHOTOS_PICKER = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const PHOTOS_APPEND = 'https://www.googleapis.com/auth/photoslibrary.appendonly';
const PHOTOS_APP_READ = 'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata';
const ADWORDS = 'https://googleapis.com/auth/adwords';
const ADMANAGER_RO = 'https://www.googleapis.com/auth/admanager.readonly';

const MAX_TEXT_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 512 * 1024;

function requireApiKey(ctx: ExecutionContext, tool: string): string {
  if (!ctx.apiKey) {
    throw new McpPlatformError('AUTH_REQUIRED', `${tool} requires GOOGLE_API_KEY.`);
  }
  return ctx.apiKey;
}

function modelArmorLocation(value: string): string {
  const loc = location(value);
  if (loc === 'global') {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Model Armor templates and sanitisation require a specific regional location (e.g. us-central1), not global.');
  }
  return loc;
}

function customerId(value: string): string {
  if (!/^\d{10,12}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'customerId must be a 10–12 digit Google Ads customer ID without hyphens.');
  }
  return value;
}

function projectId(value: string): string {
  if (!/^[a-z0-9][a-z0-9-]{4,62}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'project must be a valid Google Cloud project ID.');
  }
  return value;
}

function location(value: string): string {
  if (!/^[a-z0-9-]{2,32}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'location must be a valid GCP region (e.g. us-central1).');
  }
  return value;
}

async function oauthHeaders(
  ctx: ExecutionContext,
  scopes: readonly string[],
  toolName: string,
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const client = await ctx.getAuthClient(scopes);
  const raw = await client.getRequestHeaders?.();
  const headers: Record<string, string> = raw
    ? { ...headersToRecord(raw), 'content-type': 'application/json' }
    : {
        authorization: `Bearer ${await mintAccessToken(client, `${toolName} could not obtain an OAuth access token.`)}`,
        'content-type': 'application/json',
      };
  return { ...headers, ...extra };
}

async function requestJson(
  url: URL | string,
  init: RequestInit,
  ctx: ExecutionContext,
  toolName: string,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const res = await fetchFn(url, { ...init, redirect: 'error', signal: ctx.abortSignal });
  if (!res.ok) {
    const detail = (await readTextCapped(res, 8 * 1024).catch(() => '')).slice(0, 200);
    throw new McpPlatformError(statusToCode(res.status), `${toolName} HTTP ${res.status}: ${detail}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  if (res.status === 204) return { ok: true, status: 204 };
  const body = await readTextCapped(res, MAX_TEXT_BYTES);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return { text: body };
  }
}

async function requestImage(
  url: URL,
  ctx: ExecutionContext,
  toolName: string,
  fetchFn: typeof fetch,
): Promise<{ mimeType: string; base64: string; bytes: number }> {
  const res = await fetchFn(url, {
    method: 'GET',
    redirect: 'error',
    signal: ctx.abortSignal,
    headers: { 'X-Goog-Api-Key': requireApiKey(ctx, toolName) },
  });
  if (!res.ok) {
    const detail = (await readTextCapped(res, 8 * 1024).catch(() => '')).slice(0, 200);
    throw new McpPlatformError(statusToCode(res.status), `${toolName} HTTP ${res.status}: ${detail}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  const declared = Number(res.headers?.get?.('content-length') ?? '0');
  if (declared > MAX_IMAGE_BYTES) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${toolName} image exceeds the ${MAX_IMAGE_BYTES} byte cap.`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${toolName} image exceeds the ${MAX_IMAGE_BYTES} byte cap.`);
  }
  return {
    mimeType: res.headers?.get?.('content-type') ?? 'image/png',
    base64: buffer.toString('base64'),
    bytes: buffer.byteLength,
  };
}

/** Convenience wrapper that binds fetchFn to every handler. */
function tool<T extends z.ZodTypeAny>(
  def: (fetchFn: typeof fetch) => ToolDefinition<T>,
  fetchFn: typeof fetch,
): ToolDefinition<T> {
  return def(fetchFn);
}

export function createGooglePlatformsModule(fetchImpl: typeof fetch = fetch): IntegrationModule {
  return {
    id: 'platforms:google',
    category: 'platforms',
    displayName: 'Non-Discovery Google Platforms (Photos Picker, Maps Route Optimization/Aerial View/Map Tiles/Static/Isochrones, Model Armor, Cloud Quotas, Google Ads)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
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

      // ---------- Maps Platform: Route Optimization ----------
      tool((f) => ({
        name: 'google_maps_optimize_tours',
        service: 'maps_route_optimization',
        title: 'Optimise Vehicle Tours (Route Optimization API)',
        description: '[write] Solve a multi-vehicle routing problem via routeoptimization.googleapis.com/v1/projects/{project}:optimizeTours. Billable Maps Platform call using OAuth scope cloud-platform (the Route Optimization API rejects API keys); excluded from READ_ONLY to prevent spend.',
        inputSchema: z.object({
          project: z.string().min(1),
          model: z.record(z.string(), z.unknown()).describe('OptimizeToursRequest model (vehicles, shipments, shipmentModel).'),
          timeout: z.string().optional().describe('Solve timeout as a proto duration, e.g. "30s".'),
        }),
        requiredScopes: [CLOUD_PLATFORM],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://routeoptimization.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}:optimizeTours`);
          const headers = await oauthHeaders(ctx, [CLOUD_PLATFORM], 'google_maps_optimize_tours');
          return requestJson(
            url,
            { method: 'POST', headers, body: JSON.stringify({ model: input.model, ...(input.timeout ? { timeout: input.timeout } : {}) }) },
            ctx,
            'google_maps_optimize_tours',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Maps Platform: Aerial View ----------
      tool((f) => ({
        name: 'google_maps_aerial_lookup_video_metadata',
        service: 'maps_aerial_view',
        title: 'Look Up Aerial View Video Metadata',
        description: '[read] Fetch metadata for a 3D Aerial View video by address or videoId (requires GOOGLE_API_KEY with Aerial View API enabled).',
        inputSchema: z.object({
          address: z.string().min(1).optional(),
          videoId: z.string().min(1).optional(),
        }).refine((v) => Boolean(v.address || v.videoId), 'Provide address or videoId.'),
        requiredScopes: [],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_aerial_lookup_video_metadata');
          const url = new URL('https://aerialview.googleapis.com/v1/videos:lookupVideoMetadata');
          if (input.address) url.searchParams.set('address', input.address);
          if (input.videoId) url.searchParams.set('videoId', input.videoId);
          return requestJson(url, { method: 'GET', headers: { 'X-Goog-Api-Key': apiKey } }, ctx, 'google_maps_aerial_lookup_video_metadata', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_maps_aerial_render_video',
        service: 'maps_aerial_view',
        title: 'Render Aerial View Video',
        description: '[write] Queue an address for 3D Aerial View video rendering (billable, requires GOOGLE_API_KEY with Aerial View API enabled); excluded from READ_ONLY to prevent spend.',
        inputSchema: z.object({ address: z.string().min(1) }),
        requiredScopes: [],
        riskLevel: 'write',
        billable: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_aerial_render_video');
          const url = new URL('https://aerialview.googleapis.com/v1/videos:renderVideo');
          return requestJson(
            url,
            { method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': apiKey }, body: JSON.stringify({ address: input.address }) },
            ctx,
            'google_maps_aerial_render_video',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Maps Platform: Map Tiles ----------
      tool((f) => ({
        name: 'google_maps_tiles_create_session',
        service: 'maps_tiles',
        title: 'Create Map Tiles Session Token',
        description: '[write] Create a session token for 2D or Street View Map Tiles (billable POST createSession on tile.googleapis.com; requires GOOGLE_API_KEY).',
        inputSchema: z.object({
          mapType: z.enum(['roadmap', 'satellite', 'terrain', 'streetview']),
          language: z.string().min(2).max(20).default('en-US'),
          region: z.string().min(2).max(2).default('US'),
          imageFormat: z.enum(['png', 'jpeg']).optional(),
          scale: z.enum(['scaleFactor1x', 'scaleFactor2x', 'scaleFactor4x']).optional(),
        }),
        requiredScopes: [],
        riskLevel: 'write',
        billable: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_tiles_create_session');
          const url = new URL('https://tile.googleapis.com/v1/createSession');
          return requestJson(
            url,
            { method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': apiKey }, body: JSON.stringify(input) },
            ctx,
            'google_maps_tiles_create_session',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Maps Platform: Static / Street View Static ----------
      tool((f) => ({
        name: 'google_maps_static_map',
        service: 'maps_static',
        title: 'Get Static Map Image',
        description: '[read] Return a base64-encoded static map image (maps/api/staticmap) for a centre point, zoom and size; requires GOOGLE_API_KEY with Static Maps API enabled. Capped at 512 KB.',
        inputSchema: z.object({
          center: z.string().min(1).describe('Latitude,longitude, e.g. "37.7749,-122.4194".'),
          zoom: z.number().int().min(0).max(22).default(12),
          size: z.string().regex(/^\d{1,3}x\d{1,3}$/).default('640x480'),
          scale: z.union([z.literal(1), z.literal(2)]).default(1),
          maptype: z.enum(['roadmap', 'satellite', 'terrain', 'hybrid']).default('roadmap'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_static_map');
          const url = new URL('https://maps.googleapis.com/maps/api/staticmap');
          url.searchParams.set('center', input.center);
          url.searchParams.set('zoom', String(input.zoom));
          url.searchParams.set('size', input.size);
          url.searchParams.set('scale', String(input.scale));
          url.searchParams.set('maptype', input.maptype);
          // Upstream-verified (2026-12-26): the legacy Static Maps endpoint
          // ignores X-Goog-Api-Key and requires the `key` query parameter.
          url.searchParams.set('key', apiKey);
          return requestImage(url, ctx, 'google_maps_static_map', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_maps_street_view_static',
        service: 'maps_static',
        title: 'Get Street View Static Image',
        description: '[read] Return a base64-encoded 360° Street View Static image (maps/api/streetview) by location or pano ID; requires GOOGLE_API_KEY. Capped at 512 KB.',
        inputSchema: z.object({
          location: z.string().min(1).optional(),
          pano: z.string().min(1).optional(),
          size: z.string().regex(/^\d{1,3}x\d{1,3}$/).default('640x480'),
          heading: z.number().min(0).max(360).optional(),
          pitch: z.number().min(-90).max(90).optional(),
          fov: z.number().min(10).max(120).optional(),
        }).refine((v) => Boolean(v.location || v.pano), 'Provide location or pano.'),
        requiredScopes: [],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_street_view_static');
          const url = new URL('https://maps.googleapis.com/maps/api/streetview');
          url.searchParams.set('size', input.size);
          // Upstream-verified (2026-12-26): the legacy Street View Static
          // endpoint ignores X-Goog-Api-Key and requires the `key` query parameter.
          url.searchParams.set('key', apiKey);
          if (input.location) url.searchParams.set('location', input.location);
          if (input.pano) url.searchParams.set('pano', input.pano);
          if (input.heading !== undefined) url.searchParams.set('heading', String(input.heading));
          if (input.pitch !== undefined) url.searchParams.set('pitch', String(input.pitch));
          if (input.fov !== undefined) url.searchParams.set('fov', String(input.fov));
          return requestImage(url, ctx, 'google_maps_street_view_static', f);
        },
      }), fetchImpl),

      // ---------- Maps Platform: Isochrones ----------
      tool((f) => ({
        name: 'google_maps_isochrones_generate',
        service: 'maps_isochrones',
        title: 'Generate Reachability Isochrone',
        description: '[write] Compute a reachable-area polygon from an origin within a travel time via isochrones.googleapis.com/v1/isochrones:generate (billable POST, requires GOOGLE_API_KEY); excluded from READ_ONLY to prevent spend.',
        inputSchema: z.object({
          location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
          travelMode: z.enum(['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT']).default('DRIVE'),
          travelTime: z.string().regex(/^\d+s$/).default('900s'),
          routingPreference: z.enum(['TRAFFIC_UNAWARE', 'TRAFFIC_AWARE', 'TRAFFIC_AWARE_OPTIMAL']).optional(),
        }),
        requiredScopes: [],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const apiKey = requireApiKey(ctx, 'google_maps_isochrones_generate');
          const url = new URL('https://isochrones.googleapis.com/v1/isochrones:generate');
          return requestJson(
            url,
            { method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': apiKey }, body: JSON.stringify(input) },
            ctx,
            'google_maps_isochrones_generate',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Cloud: Model Armor ----------
      tool((f) => ({
        name: 'google_model_armor_list_templates',
        service: 'model_armor',
        title: 'List Model Armor Templates',
        description: '[read] List Model Armor safety screening templates in a Google Cloud project/location.',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1').describe('Model Armor location (regional .rep.googleapis.com endpoint is required).'),
          pageSize: z.number().int().min(1).max(100).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_model_armor_list_templates') }, ctx, 'google_model_armor_list_templates', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_model_armor_sanitize_user_prompt',
        service: 'model_armor',
        title: 'Sanitise User Prompt with Model Armor',
        description: '[write] Screen a user prompt for prompt injection and sensitive data via modelarmor.<location>.rep.googleapis.com/v1/...:sanitizeUserPrompt (POST; requires cloud-platform scope and the regional Model Armor endpoint — the global host does not support sanitisation).',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1'),
          template: z.string().min(1),
          prompt: z.string().min(1).max(32_000),
        }),
        requiredScopes: [CLOUD_PLATFORM],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(
            `https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates/${encodeURIComponent(input.template)}:sanitizeUserPrompt`,
          );
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM], 'google_model_armor_sanitize_user_prompt'), body: JSON.stringify({ userPrompt: { text: input.prompt } }) },
            ctx,
            'google_model_armor_sanitize_user_prompt',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_model_armor_sanitize_model_response',
        service: 'model_armor',
        title: 'Sanitise Model Response with Model Armor',
        description: '[write] Screen a model response for unsafe content and data leakage via modelarmor.<location>.rep.googleapis.com/v1/...:sanitizeModelResponse (POST; requires cloud-platform scope and the regional Model Armor endpoint).',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1'),
          template: z.string().min(1),
          response: z.string().min(1).max(32_000),
        }),
        requiredScopes: [CLOUD_PLATFORM],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(
            `https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates/${encodeURIComponent(input.template)}:sanitizeModelResponse`,
          );
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM], 'google_model_armor_sanitize_model_response'), body: JSON.stringify({ modelResponse: { text: input.response } }) },
            ctx,
            'google_model_armor_sanitize_model_response',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Cloud: Cloud Quotas ----------
      tool((f) => ({
        name: 'google_cloud_quotas_list_quota_infos',
        service: 'cloud_quotas',
        title: 'List Cloud Quota Infos',
        description: '[read] List quota metadata and current status for a Google Cloud service via cloudquotas.googleapis.com.',
        inputSchema: z.object({
          parent: z.string().regex(/^(projects|folders|organizations)\/[a-zA-Z0-9_-]+\/locations\/[a-z0-9-]+\/services\/[a-z0-9.-]+$/).describe('Full service parent, e.g. "projects/my-project/locations/global/services/compute.googleapis.com".'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://cloudquotas.googleapis.com/v1/${input.parent}/quotaInfos`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_cloud_quotas_list_quota_infos') }, ctx, 'google_cloud_quotas_list_quota_infos', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_cloud_quotas_list_quota_preferences',
        service: 'cloud_quotas',
        title: 'List Cloud Quota Preferences',
        description: '[read] List requested quota preferences (adjustment requests and their status) for a project, folder or organisation.',
        inputSchema: z.object({
          parent: z.string().regex(/^(projects|folders|organizations)\/[a-zA-Z0-9_-]+\/locations\/[a-z0-9-]+$/).describe('Full parent, e.g. "projects/my-project/locations/global".'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://cloudquotas.googleapis.com/v1/${input.parent}/quotaPreferences`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_cloud_quotas_list_quota_preferences') }, ctx, 'google_cloud_quotas_list_quota_preferences', f);
        },
      }), fetchImpl),

      // ---------- Google Ads API v26 ----------
      tool((f) => ({
        name: 'google_ads_search',
        service: 'google_ads',
        title: 'Search Google Ads (GAQL)',
        description: '[write] Run a Google Ads Query Language (GAQL) report via googleads.googleapis.com/v26/customers/{customerId}/googleAds:search. Requires the adwords OAuth scope and, when accessing through a manager account, loginCustomerId. Developer tokens were sunset on 2026-09-09 and are ignored by the API. Billable/quota-consuming POST classified write so READ_ONLY never incurs spend.',
        inputSchema: z.object({
          customerId: z.string().min(10).max(12).describe('10–12 digit customer ID without hyphens.'),
          query: z.string().min(1).max(32_000).describe('GAQL SELECT query.'),
          loginCustomerId: z.string().min(10).max(12).optional().describe('Manager customer ID without hyphens (sets login-customer-id header).'),
          pageToken: z.string().optional(),
          pageSize: z.number().int().min(1).max(10_000).optional(),
          validateOnly: z.boolean().optional(),
        }),
        requiredScopes: [ADWORDS],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const id = customerId(input.customerId);
          const headers = await oauthHeaders(ctx, [ADWORDS], 'google_ads_search', input.loginCustomerId ? { 'login-customer-id': customerId(input.loginCustomerId) } : {});
          return requestJson(
            `https://googleads.googleapis.com/v26/customers/${id}/googleAds:search`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                query: input.query,
                ...(input.pageToken ? { pageToken: input.pageToken } : {}),
                ...(input.pageSize ? { pageSize: input.pageSize } : {}),
                ...(input.validateOnly ? { validateOnly: true } : {}),
              }),
            },
            ctx,
            'google_ads_search',
            f,
          );
        },
      }), fetchImpl),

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

      // ---------- Google Ad Manager API v1 (GA 2026-12-08; SOAP deprecated) ----------
      tool((f) => ({
        name: 'google_admanager_list_networks',
        service: 'admanager',
        title: 'List Google Ad Manager Networks',
        description: '[read] List Google Ad Manager networks the authenticated user can access via Ad Manager REST v1 (admanager.readonly scope; SOAP API is deprecated in favour of this REST API).',
        inputSchema: z.object({
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL('https://admanager.googleapis.com/v1/networks');
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_networks') }, ctx, 'google_admanager_list_networks', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_list_orders',
        service: 'admanager',
        title: 'List Ad Manager Orders',
        description: '[read] List orders in an Ad Manager network (v1/networks/{networkCode}/orders, admanager.readonly scope).',
        inputSchema: z.object({
          parent: z.string().regex(/^networks\/\d+$/).describe('Network resource parent, e.g. "networks/12345678".'),
          filter: z.string().max(1000).optional().describe('Ad Manager filter expression.'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.parent}/orders`);
          if (input.filter) url.searchParams.set('filter', input.filter);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_orders') }, ctx, 'google_admanager_list_orders', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_list_line_items',
        service: 'admanager',
        title: 'List Ad Manager Line Items',
        description: '[read] List line items in an Ad Manager network (v1/networks/{networkCode}/lineItems, admanager.readonly scope).',
        inputSchema: z.object({
          parent: z.string().regex(/^networks\/\d+$/),
          filter: z.string().max(1000).optional(),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.parent}/lineItems`);
          if (input.filter) url.searchParams.set('filter', input.filter);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_line_items') }, ctx, 'google_admanager_list_line_items', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_run_report',
        service: 'admanager',
        title: 'Run Ad Manager Interactive Report',
        description: '[read] Run an Ad Manager Interactive Report via POST /v1/{name}:run using the read-only admanager.readonly OAuth scope (readOnlyHint=true). Requires a saved report resource name networks/<networkCode>/reports/<reportId>.',
        inputSchema: z.object({
          name: z.string().regex(/^networks\/\d+\/reports\/\d+$/).describe('Report resource name, e.g. "networks/12345678/reports/987654".'),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.name}:run`);
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_run_report'), body: '{}' },
            ctx,
            'google_admanager_run_report',
            f,
          );
        },
      }), fetchImpl),
    ],
  };
}
