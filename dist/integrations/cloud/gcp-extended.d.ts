import type { IntegrationModule } from '../types.js';
/**
 * Broader Google Cloud platform module. All tools authenticate via the
 * configured account (OAuth or ADC) with cloud-platform scopes, which is
 * why they live behind the read/write policy gates.
 */
export declare const cloudPlatformModule: IntegrationModule;
