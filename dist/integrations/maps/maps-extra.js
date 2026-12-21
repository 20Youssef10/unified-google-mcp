import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
function requireApiKey(ctx) {
    if (!ctx.apiKey) {
        throw new McpPlatformError('AUTH_REQUIRED', 'Maps Platform tools require GOOGLE_API_KEY.');
    }
    return ctx.apiKey;
}
/**
 * v0.4.0 Maps Platform expansion: Street View panorama metadata and the
 * environment APIs (Weather, Air Quality, Pollen) on Google Maps Platform.
 * These require the corresponding API enabled on the key (Maps console).
 */
export function createMapsExtraModule(fetchFn = fetch) {
    return {
        id: 'maps:environment',
        category: 'maps',
        displayName: 'Maps Extras (Street View metadata, Weather, Air Quality, Pollen)',
        mode: 'direct_rest',
        requiredScopes: [],
        tools: [
            {
                name: 'google_maps_street_view_metadata',
                service: 'maps',
                title: 'Street View Panorama Metadata',
                description: 'Check whether Street View coverage exists at a location (pano id, date, copyright); no image bytes are returned.',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                    radius: z.number().int().min(1).max(50_000).default(50).describe('Search radius in meters for the nearest pano.'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const url = new URL('https://maps.googleapis.com/maps/api/streetview/metadata/json');
                    url.searchParams.set('location', `${input.latitude},${input.longitude}`);
                    url.searchParams.set('radius', String(input.radius));
                    url.searchParams.set('source', 'default');
                    url.searchParams.set('key', apiKey);
                    const res = await fetchFn(url, { signal: ctx.abortSignal });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Street View metadata HTTP ${res.status}`);
                    }
                    const body = (await res.json());
                    return {
                        status: body.status,
                        panoId: body.pano_id,
                        location: body.location,
                        captureDate: body.date,
                        copyright: body.copyright,
                    };
                },
            },
            {
                name: 'google_weather_current_conditions',
                service: 'maps',
                title: 'Get Current Weather',
                description: 'Current conditions (Google Weather API on Maps Platform): temperature, humidity, wind, conditions — requires Weather API enabled on the key.',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const url = new URL('https://weather.googleapis.com/v1/currentConditions:lookup');
                    url.searchParams.set('location.latitude', String(input.latitude));
                    url.searchParams.set('location.longitude', String(input.longitude));
                    url.searchParams.set('key', apiKey);
                    const res = await fetchFn(url, { signal: ctx.abortSignal });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Weather API HTTP ${res.status}: ${detail.slice(0, 200)} (Weather API must be enabled for the key)`, { retryable: res.status >= 500 || res.status === 429 });
                    }
                    return (await res.json());
                },
            },
            {
                name: 'google_air_quality_current_conditions',
                service: 'maps',
                title: 'Get Air Quality',
                description: 'Current air quality index and pollutants (Air Quality API on Maps Platform).',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const url = new URL('https://airquality.googleapis.com/v1/currentConditions:lookup');
                    url.searchParams.set('key', apiKey);
                    const res = await fetchFn(url, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            location: { latitude: input.latitude, longitude: input.longitude },
                            universalAqi: true,
                            languageCode: 'en',
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Air Quality API HTTP ${res.status}: ${detail.slice(0, 200)} (Air Quality API must be enabled for the key)`, { retryable: res.status >= 500 || res.status === 429 });
                    }
                    return (await res.json());
                },
            },
            {
                name: 'google_pollen_forecast',
                service: 'maps',
                title: 'Get Pollen Forecast',
                description: 'Daily pollen forecast (grass/ragweed/tree, index and description) for a location (Pollen API on Maps Platform).',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                    days: z.number().int().min(1).max(5).default(1),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const url = new URL('https://pollen.googleapis.com/v1/forecast:lookup');
                    url.searchParams.set('location.latitude', String(input.latitude));
                    url.searchParams.set('location.longitude', String(input.longitude));
                    url.searchParams.set('days', String(input.days));
                    url.searchParams.set('languageCode', 'en');
                    url.searchParams.set('key', apiKey);
                    const res = await fetchFn(url, { signal: ctx.abortSignal });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Pollen API HTTP ${res.status}: ${detail.slice(0, 200)}`);
                    }
                    return (await res.json());
                },
            },
        ],
    };
}
//# sourceMappingURL=maps-extra.js.map