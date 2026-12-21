import type { IntegrationModule } from '../types.js';
/**
 * v0.3.0 Google Cloud Platform expansion. Every module below authenticates
 * through the configured account (OAuth or ADC) with read-only
 * cloud-platform scopes, mirroring the cloud:platform posture.
 */
export declare const cloudFunctionsModule: IntegrationModule;
export declare const cloudSchedulerModule: IntegrationModule;
export declare const cloudTasksModule: IntegrationModule;
export declare const cloudKmsModule: IntegrationModule;
export declare const gkeModule: IntegrationModule;
export declare const artifactRegistryModule: IntegrationModule;
export declare const cloudBuildModule: IntegrationModule;
export declare const cloudDnsModule: IntegrationModule;
export declare const spannerModule: IntegrationModule;
export declare const bigtableModule: IntegrationModule;
export declare const vertexAiModule: IntegrationModule;
