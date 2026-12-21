import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import type { IntegrationModule } from '../types.js';

export function createMapsModule(fetchFn: typeof fetch = fetch): IntegrationModule {
  return {
    id: 'maps:platform',
    category: 'maps',
    displayName: 'Google Maps Platform',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_maps_geocode',
        service: 'maps',
        title: 'Geocode Address',
        description: 'Convert a postal address or place string into geographic coordinates via Google Geocoding API.',
        inputSchema: z.object({ address: z.string().min(1).max(500) }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          if (!ctx.apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Maps Geocoding requires GOOGLE_API_KEY.');
          }
          const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
          url.searchParams.set('address', input.address);
          url.searchParams.set('key', ctx.apiKey);
          const res = await fetchFn(url, { signal: ctx.abortSignal });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Geocoding API HTTP ${res.status}`, {
              retryable: res.status >= 500 || res.status === 429,
            });
          }
          const body = (await res.json()) as { status?: string; error_message?: string };
          if (body.status && body.status !== 'OK' && body.status !== 'ZERO_RESULTS') {
            const code =
              body.status === 'OVER_QUERY_LIMIT'
                ? 'RATE_LIMITED'
                : body.status === 'REQUEST_DENIED'
                  ? 'AUTH_REQUIRED'
                  : body.status === 'INVALID_REQUEST'
                    ? 'INVALID_ARGUMENT'
                    : 'UPSTREAM_ERROR';
            throw new McpPlatformError(code, body.error_message ?? `Geocoding status: ${body.status}`, {
              retryable: code === 'RATE_LIMITED',
            });
          }
          return body;
        },
      },
      {
        name: 'google_maps_search_places',
        service: 'maps',
        title: 'Search Places (Text Search)',
        description: 'Search places, businesses, and points of interest using Google Places API (New).',
        inputSchema: z.object({
          textQuery: z.string().min(1).max(300),
          maxResultCount: z.number().int().min(1).max(20).default(5),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          if (!ctx.apiKey) {
            throw new McpPlatformError('AUTH_REQUIRED', 'Places search requires GOOGLE_API_KEY.');
          }
          const res = await fetchFn('https://places.googleapis.com/v1/places:searchText', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-Goog-Api-Key': ctx.apiKey,
              'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.rating,places.location',
            },
            body: JSON.stringify({
              textQuery: input.textQuery,
              maxResultCount: input.maxResultCount,
            }),
            signal: ctx.abortSignal,
          });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Places API HTTP ${res.status}`, {
              retryable: res.status >= 500 || res.status === 429,
            });
          }
          return await res.json();
        },
      },
    ],
  };
}
