import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { ExecutionContext, IntegrationModule } from '../types.js';

/**
 * P2 #12 — Maps breadth.
 *
 * Places Autocomplete + photo media, Solar API, Roads API (snap-to-road /
 * nearest-roads) and Geolocation API. Shapes verified against live Discovery
 * documents fetched 2026-12-21 (places v1, solar v1, roads v1). Geolocation
 * has no published Discovery document; its REST contract is documented at
 * developers.google.com/maps/documentation/geolocation and called directly.
 *
 * All tools are API-key authenticated (X-Goog-Api-Key / X-Goog-FieldMask),
 * have no OAuth scopes, and are `read` (they incur API-key quota but no
 * per-call billing beyond the API key's own quota — operators can still opt
 * out via ENABLED_TOOLS).
 */
const PLACES = 'https://places.googleapis.com';
const SOLAR = 'https://solar.googleapis.com/v1';
const ROADS = 'https://roads.googleapis.com/v1';
const GEOLOCATION = 'https://www.googleapis.com/geolocation/v1/geolocate';

function apiKey(ctx: ExecutionContext): string {
  if (!ctx.apiKey) throw new McpPlatformError('AUTH_REQUIRED', 'GOOGLE_API_KEY is required for Maps Platform tools.');
  return ctx.apiKey;
}

export function createMapsBreadthModule(fetchFn: typeof fetch = fetch): IntegrationModule {
  return {
    id: 'maps:breadth',
    category: 'maps',
    displayName: 'Maps Breadth (Places Autocomplete, Solar, Roads, Geolocation)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_maps_autocomplete',
        service: 'maps',
        title: 'Places Autocomplete',
        description: 'Autocomplete place predictions from a partial query (Places API New places.autocomplete).',
        inputSchema: z.object({
          input: z.string().min(1).describe('Partial place name or address.'),
          includedPrimaryTypes: z.array(z.string()).optional(),
          includedRegionCodes: z.array(z.string()).optional(),
          locationBias: z.object({ latitude: z.number(), longitude: z.number(), radius: z.number().positive() }).optional(),
          languageCode: z.string().optional(),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const body: Record<string, unknown> = { input: input.input };
          if (input.includedPrimaryTypes) body.includedPrimaryTypes = input.includedPrimaryTypes;
          if (input.includedRegionCodes) body.includedRegionCodes = input.includedRegionCodes;
          if (input.languageCode) body.languageCode = input.languageCode;
          if (input.locationBias) {
            body.locationBias = {
              circle: {
                center: { latitude: input.locationBias.latitude, longitude: input.locationBias.longitude },
                radius: input.locationBias.radius,
              },
            };
          }
          return await restCall(
            `${PLACES}/v1/places:autocomplete`,
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'X-Goog-Api-Key': key,
                'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat',
              },
              body: JSON.stringify(body),
            },
            ctx,
            'google_maps_autocomplete',
            fetchFn,
          );
        },
      },
      {
        name: 'google_maps_place_photo',
        service: 'maps',
        title: 'Get Place Photo Media',
        description: 'Fetch a place photo by resource name (places.photos.getMedia) with optional max dimensions.',
        inputSchema: z.object({
          photoName: z.string().min(1).describe('places/{place}/photos/{photo} resource name.'),
          maxWidthPx: z.number().int().min(1).max(16384).optional(),
          maxHeightPx: z.number().int().min(1).max(16384).optional(),
          skipHttpRedirect: z.boolean().default(true),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(PLACES, `/v1/${resourcePath(input.photoName, 'photoName')}`, {
            maxWidthPx: input.maxWidthPx, maxHeightPx: input.maxHeightPx, skipHttpRedirect: input.skipHttpRedirect,
          });
          return await restCall(url, { method: 'GET', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_place_photo', fetchFn);
        },
      },
      {
        name: 'google_maps_solar_building_insights',
        service: 'solar',
        title: 'Solar Building Insights',
        description: 'Find solar potential and building insights near a location (solar.buildingInsights.findClosest).',
        inputSchema: z.object({
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          requiredQuality: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional(),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(SOLAR, '/buildingInsights:findClosest', {
            'location.latitude': input.latitude, 'location.longitude': input.longitude, requiredQuality: input.requiredQuality,
          });
          return await restCall(url, { method: 'GET', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_solar_building_insights', fetchFn);
        },
      },
      {
        name: 'google_maps_solar_data_layers',
        service: 'solar',
        title: 'Solar Data Layers',
        description: 'Get solar imagery/data layer URLs for a region (solar.dataLayers.get).',
        inputSchema: z.object({
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          radiusMeters: z.number().positive().max(10000),
          pixelSizeMeters: z.number().positive().optional(),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(SOLAR, '/dataLayers:get', {
            'location.latitude': input.latitude, 'location.longitude': input.longitude,
            radiusMeters: input.radiusMeters, pixelSizeMeters: input.pixelSizeMeters,
          });
          return await restCall(url, { method: 'GET', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_solar_data_layers', fetchFn);
        },
      },
      {
        name: 'google_maps_solar_geotiff',
        service: 'solar',
        title: 'Get Solar GeoTIFF URL',
        description: 'Resolve a signed GeoTIFF download URL from a solar data layer id (solar.geoTiff.get).',
        inputSchema: z.object({ id: z.string().min(1) }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(SOLAR, '/geoTiff:get', { id: input.id });
          return await restCall(url, { method: 'GET', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_solar_geotiff', fetchFn);
        },
      },
      {
        name: 'google_maps_snap_to_roads',
        service: 'maps',
        title: 'Snap Coordinates to Roads',
        description: 'Snap a path of GPS coordinates to known road segments (roads.snapToRoads).',
        inputSchema: z.object({
          path: z.string().min(1).describe('Pipe-separated lat,lng coordinates, e.g. -35.27801,149.12958|-35.28032,149.12907.'),
          interpolate: z.boolean().default(false),
          travelMode: z.enum(['DRIVING', 'WALKING']).optional(),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(ROADS, '/snapToRoads', { path: input.path, interpolate: input.interpolate, travelMode: input.travelMode });
          return await restCall(url, { method: 'GET', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_snap_to_roads', fetchFn);
        },
      },
      {
        name: 'google_maps_nearest_roads',
        service: 'maps',
        title: 'Nearest Roads',
        description: 'Find the nearest road segment for each coordinate (roads.nearestRoads).',
        inputSchema: z.object({
          points: z.string().min(1).describe('Pipe-separated lat,lng coordinates.'),
          travelMode: z.enum(['DRIVING', 'WALKING']).optional(),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const url = queryUrl(ROADS, '/nearestRoads', { points: input.points, travelMode: input.travelMode });
          return await restCall(url, { method: 'POST', headers: { 'X-Goog-Api-Key': key } }, ctx, 'google_maps_nearest_roads', fetchFn);
        },
      },
      {
        name: 'google_maps_geolocate',
        service: 'maps',
        title: 'Geolocate from Wi-Fi / Cell Towers',
        description: 'Estimate a device location from nearby Wi-Fi access points or cell towers (Geolocation API).',
        inputSchema: z.object({
          wifiAccessPoints: z.array(z.object({ macAddress: z.string().min(1), signalStrength: z.number().optional() })).optional(),
          cellTowers: z.array(z.object({ cellId: z.number().int().optional(), locationAreaCode: z.number().int().optional(), mobileCountryCode: z.number().int().optional(), mobileNetworkCode: z.number().int().optional() })).optional(),
          considerIp: z.boolean().default(false),
        }).refine((v) => (v.wifiAccessPoints?.length ?? 0) > 0 || (v.cellTowers?.length ?? 0) > 0, 'At least one wifiAccessPoint or cellTower is required.'),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const key = apiKey(ctx);
          const body = {
            considerIp: input.considerIp,
            ...(input.wifiAccessPoints ? { wifiAccessPoints: input.wifiAccessPoints } : {}),
            ...(input.cellTowers ? { cellTowers: input.cellTowers } : {}),
          };
          // LOW-001: API key in the X-Goog-Api-Key header, never the query string.
          return await restCall(GEOLOCATION, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key }, body: JSON.stringify(body) }, ctx, 'google_maps_geolocate', fetchFn);
        },
      },
    ],
  };
}
