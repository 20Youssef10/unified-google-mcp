import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const ROUTES_FIELD_MASK = 'routes.duration,routes.distanceMeters,routes.legs.duration,routes.legs.distance,routes.legs.steps.transitDetails,routes.legs.steps.navigationInstruction,routes.legs.steps.travelMode,routes.routeLabels,routes.description';
const PLACES_DETAILS_FIELDS = 'id,displayName,formattedAddress,location,rating,userRatingCount,websiteUri,internationalPhoneNumber,regularOpeningHours,currentOpeningHours,businessStatus,priceLevel,types,addressComponents';
function requireApiKey(ctx) {
    if (!ctx.apiKey) {
        throw new McpPlatformError('AUTH_REQUIRED', 'Maps Platform tools require GOOGLE_API_KEY.');
    }
    return ctx.apiKey;
}
function throwForMapsStatus(status, errorMessage) {
    if (status === undefined || status === 'OK' || status === 'ZERO_RESULTS') {
        return;
    }
    const code = status === 'OVER_QUERY_LIMIT'
        ? 'RATE_LIMITED'
        : status === 'REQUEST_DENIED'
            ? 'AUTH_REQUIRED'
            : status === 'INVALID_REQUEST'
                ? 'INVALID_ARGUMENT'
                : 'UPSTREAM_ERROR';
    throw new McpPlatformError(code, errorMessage ?? `Maps API status: ${status}`, {
        retryable: code === 'RATE_LIMITED',
    });
}
async function mapsLegacyJson(fetchFn, path, params, signal, apiKey) {
    const url = new URL(`https://maps.googleapis.com/maps/api/${path}`);
    for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
    }
    url.searchParams.set('key', apiKey);
    const res = await fetchFn(url, { signal });
    if (!res.ok) {
        throw new McpPlatformError('UPSTREAM_ERROR', `Maps API HTTP ${res.status}`, {
            retryable: res.status >= 500 || res.status === 429,
        });
    }
    const body = (await res.json());
    throwForMapsStatus(body.status, body.error_message);
    return body;
}
/** Google Maps Platform integration: Geocoding, Routes API, Places API (New), and web services. */
export function createMapsModule(fetchFn = fetch) {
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
                    const apiKey = requireApiKey(ctx);
                    return mapsLegacyJson(fetchFn, 'geocode/json', { address: input.address }, ctx.abortSignal, apiKey);
                },
            },
            {
                name: 'google_maps_reverse_geocode',
                service: 'maps',
                title: 'Reverse Geocode Coordinates',
                description: 'Convert coordinates (lat,lng) into a formatted address via Google Geocoding API.',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    return mapsLegacyJson(fetchFn, 'geocode/json', { latlng: `${input.latitude},${input.longitude}` }, ctx.abortSignal, apiKey);
                },
            },
            {
                name: 'google_maps_get_directions',
                service: 'maps',
                title: 'Get Route Directions',
                description: 'Compute a driving/walking/bicycling/transit route between origin and destination via the Routes API, with distance, duration and step-by-step instructions.',
                inputSchema: z.object({
                    origin: z.string().min(1).max(200).describe('Address or "lat,lng" of the start'),
                    destination: z.string().min(1).max(200).describe('Address or "lat,lng" of the end'),
                    travelMode: z.enum(['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT', 'TWO_WHEELER']).default('DRIVE'),
                    alternatives: z.boolean().default(false),
                    departureTime: z.string().optional().describe('RFC 3339 departure time for traffic-aware routing'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn('https://routes.googleapis.com/directions/v2:computeRoutes', {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': ROUTES_FIELD_MASK,
                        },
                        body: JSON.stringify({
                            origin: { address: input.origin },
                            destination: { address: input.destination },
                            travelMode: input.travelMode,
                            computeAlternatives: input.alternatives,
                            ...(input.travelMode === 'TRANSIT' && input.departureTime
                                ? { transitPreferences: { departureTime: input.departureTime } }
                                : {}),
                            ...(input.departureTime && input.travelMode === 'DRIVE' ? { departureTime: input.departureTime } : {}),
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Routes API HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    return await res.json();
                },
            },
            {
                name: 'google_maps_distance_matrix',
                service: 'maps',
                title: 'Distance Matrix',
                description: 'Compute distances and durations between one or more origins and destinations via the Routes API matrix endpoint.',
                inputSchema: z.object({
                    origins: z.array(z.string().min(1).max(200)).min(1).max(25),
                    destinations: z.array(z.string().min(1).max(200)).min(1).max(25),
                    travelMode: z.enum(['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT', 'TWO_WHEELER']).default('DRIVE'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,condition',
                        },
                        body: JSON.stringify({
                            origins: input.origins.map((o) => ({ waypoint: { address: o } })),
                            destinations: input.destinations.map((d) => ({ waypoint: { address: d } })),
                            travelMode: input.travelMode,
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        const detail = await res.text().catch(() => '');
                        throw new McpPlatformError('UPSTREAM_ERROR', `Route Matrix API HTTP ${res.status}: ${detail.slice(0, 300)}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    return await res.json();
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
                    locationBias: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radiusMeters: z.number().int().min(1).max(50_000).optional() }).optional().describe('Optional circle bias around coordinates'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn('https://places.googleapis.com/v1/places:searchText', {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': `places.id,places.displayName,places.formattedAddress,places.rating,places.location,places.types,places.userRatingCount,places.priceLevel,places.websiteUri`,
                        },
                        body: JSON.stringify({
                            textQuery: input.textQuery,
                            maxResultCount: input.maxResultCount,
                            locationBias: input.locationBias
                                ? {
                                    circle: {
                                        center: { latitude: input.locationBias.latitude, longitude: input.locationBias.longitude },
                                        radius: input.locationBias.radiusMeters ?? 5_000,
                                    },
                                }
                                : undefined,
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
            {
                name: 'google_maps_nearby_search',
                service: 'maps',
                title: 'Search Nearby Places',
                description: 'Search places near given coordinates using Places API (New) Nearby Search.',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                    includedTypes: z.array(z.string().min(1)).max(5).default([]).describe('Place types to include, e.g. restaurant'),
                    radiusMeters: z.number().int().min(1).max(50_000).default(3_000),
                    maxResultCount: z.number().int().min(1).max(20).default(5),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn('https://places.googleapis.com/v1/places:searchNearby', {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.rating,places.location,places.types,places.userRatingCount,places.businessStatus',
                        },
                        body: JSON.stringify({
                            includedTypes: input.includedTypes.length ? input.includedTypes : undefined,
                            maxResultCount: input.maxResultCount,
                            locationRestriction: {
                                circle: {
                                    center: { latitude: input.latitude, longitude: input.longitude },
                                    radius: input.radiusMeters,
                                },
                            },
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Places Nearby API HTTP ${res.status}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    return await res.json();
                },
            },
            {
                name: 'google_maps_place_details',
                service: 'maps',
                title: 'Get Place Details',
                description: 'Fetch full details of a place by its Places API (New) resource name or place ID, including hours, phone, website, and address components.',
                inputSchema: z.object({
                    placeId: z.string().min(1).describe('Place resource name, e.g. places/ChIJ...'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn(`https://places.googleapis.com/v1/${encodeURIComponent(input.placeId)}`, {
                        headers: {
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': PLACES_DETAILS_FIELDS,
                            accept: 'application/json',
                        },
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Place Details API HTTP ${res.status}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    return await res.json();
                },
            },
            {
                name: 'google_maps_timezone',
                service: 'maps',
                title: 'Get Timezone',
                description: 'Return the IANA timezone ID, local time offset, and name for given coordinates.',
                inputSchema: z.object({
                    latitude: z.number().min(-90).max(90),
                    longitude: z.number().min(-180).max(180),
                    timestamp: z.string().optional().describe('ISO timestamp; defaults to now'),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    return mapsLegacyJson(fetchFn, 'timezone/json', {
                        location: `${input.latitude},${input.longitude}`,
                        timestamp: Math.floor(new Date(input.timestamp ?? Date.now()).getTime() / 1000).toString(),
                    }, ctx.abortSignal, apiKey);
                },
            },
            {
                name: 'google_maps_elevation',
                service: 'maps',
                title: 'Get Elevation',
                description: 'Return elevation in meters for up to 8 coordinate points.',
                inputSchema: z.object({
                    points: z.array(z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })).min(1).max(8),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const locations = input.points.map((p) => `${p.latitude},${p.longitude}`).join('|');
                    return mapsLegacyJson(fetchFn, 'elevation/json', { locations }, ctx.abortSignal, apiKey);
                },
            },
            {
                name: 'google_maps_validate_address',
                service: 'maps',
                title: 'Validate Address',
                description: 'Validate and correct a postal address via the Address Validation API (returns standardized address plus USPS/missing-component signals).',
                inputSchema: z.object({
                    addressLines: z.array(z.string().min(1)).min(1).max(5),
                    regionCode: z.string().length(2).optional().describe('ISO 3166-1 alpha-2 country hint, e.g. EG'),
                    locality: z.string().optional(),
                    postalCode: z.string().optional(),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'extended',
                async handler(input, ctx) {
                    const apiKey = requireApiKey(ctx);
                    const res = await fetchFn('https://addressvalidation.googleapis.com/v1:validateAddress', {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                        },
                        body: JSON.stringify({
                            address: {
                                regionCode: input.regionCode,
                                locality: input.locality,
                                postalCode: input.postalCode,
                                addressLines: input.addressLines,
                            },
                            previousResponseId: undefined,
                        }),
                        signal: ctx.abortSignal,
                    });
                    if (!res.ok) {
                        throw new McpPlatformError('UPSTREAM_ERROR', `Address Validation API HTTP ${res.status}`, {
                            retryable: res.status >= 500 || res.status === 429,
                        });
                    }
                    return await res.json();
                },
            },
        ],
    };
}
//# sourceMappingURL=maps.js.map