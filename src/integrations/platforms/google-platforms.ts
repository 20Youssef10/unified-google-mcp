import type { IntegrationModule } from '../types.js';
import { createAdManagerTools } from './google-admanager.js';
import { createGoogleAdsTools } from './google-ads.js';
import { createCloudPlatformTools } from './google-cloud-platforms.js';
import { createMapsPlatformTools } from './google-maps-platforms.js';
import { createPhotosLibraryTools, createPhotosPickerTools } from './google-photos.js';

/**
 * Curated adapters for Google platforms that are NOT in the Discovery Directory
 * (or whose Discovery surface is insufficient), as catalogued in
 * `docs/review/Missing Google Apis And Services.md`:
 *   - Google Photos Picker API (user OAuth only; replaces removed library scopes)
 *   - Google Photos Library API (app-created content only)
 *   - Maps Platform: Route Optimization, Aerial View, Map Tiles, Static Maps,
 *     Street View Static, Isochrones
 *   - Cloud: Model Armor, Cloud Quotas
 *   - Google Ads API v26 (GAQL reporting) and Ad Manager REST v1
 *
 * Platform families live in sibling modules; this aggregator keeps the stable
 * `platforms:google` integration module id and tool ordering.
 */
export function createGooglePlatformsModule(fetchImpl: typeof fetch = fetch): IntegrationModule {
  return {
    id: 'platforms:google',
    category: 'platforms',
    displayName: 'Non-Discovery Google Platforms (Photos Picker/Library, Maps Route Optimization/Aerial View/Map Tiles/Static/Isochrones, Model Armor, Cloud Quotas, Google Ads/Ad Manager)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      ...createPhotosPickerTools(fetchImpl),
      ...createMapsPlatformTools(fetchImpl),
      ...createCloudPlatformTools(fetchImpl),
      ...createGoogleAdsTools(fetchImpl),
      ...createPhotosLibraryTools(fetchImpl),
      ...createAdManagerTools(fetchImpl),
    ],
  };
}
