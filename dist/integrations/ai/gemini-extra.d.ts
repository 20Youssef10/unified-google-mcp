import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 Gemini API expansion: server-streamed generation aggregated for MCP
 * tool responses, token counting, the Files API inventory, and image
 * generation with Gemini image models.
 */
export declare function createGeminiExtraModule(fetchFn?: typeof fetch, apiKeyOverride?: string): IntegrationModule;
