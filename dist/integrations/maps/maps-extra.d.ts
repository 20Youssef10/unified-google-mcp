import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 Maps Platform expansion: Street View panorama metadata and the
 * environment APIs (Weather, Air Quality, Pollen) on Google Maps Platform.
 * These require the corresponding API enabled on the key (Maps console).
 */
export declare function createMapsExtraModule(fetchFn?: typeof fetch): IntegrationModule;
