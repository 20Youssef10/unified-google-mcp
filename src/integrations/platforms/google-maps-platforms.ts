import { z } from 'zod';
import type { AnyToolDefinition } from '../types.js';
import { CLOUD_PLATFORM, oauthHeaders, projectId, requestImage, requestJson, requireApiKey, tool } from './platform-helpers.js';

/** Maps Platform non-Discovery tools: Route Optimization, Aerial View, Map Tiles, Static/Street View and Isochrones. */
export function createMapsPlatformTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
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
  ];
}
