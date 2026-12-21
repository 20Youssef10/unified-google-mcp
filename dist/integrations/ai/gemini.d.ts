import type { IntegrationModule } from '../types.js';
/**
 * Gemini AI module built on the public Gemini API (generativelanguage.googleapis.com).
 * Authenticates with an API key (GOOGLE_GEMINI_API_KEY or GOOGLE_API_KEY).
 * Uses the Interactions API (POST /v1beta/interactions).
 */
export declare function createGeminiModule(fetchFn?: typeof fetch, apiKeyOverride?: string): IntegrationModule;
