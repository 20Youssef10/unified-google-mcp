import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 Cloud AI module: Vertex AI streaming generation and embeddings
 * (publisher models), Cloud Vision annotation, Natural Language analysis,
 * Speech-to-Text and Text-to-Speech.
 */
export declare function createCloudAiModule(fetchFn?: typeof fetch): IntegrationModule;
