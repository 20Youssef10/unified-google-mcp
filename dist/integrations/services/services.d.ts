import type { IntegrationModule } from '../types.js';
/**
 * Google public web services: Cloud Translation, Programmable Search Engine
 * (Custom Search JSON API) and Google Books. All authenticate with API keys.
 */
export interface ServicesModuleOptions {
    fetchFn?: typeof fetch;
    /** Dedicated Programmable Search key; falls back to the shared GOOGLE_API_KEY when absent. */
    cseKey?: string;
}
export declare function createServicesModule(options?: ServicesModuleOptions): IntegrationModule;
