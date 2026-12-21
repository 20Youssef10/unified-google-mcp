import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 YouTube Data API expansion: playlist management, playlist item
 * insertion and comment posting. Video upload is deliberately not offered
 * (resumable multi-GB uploads are a poor fit for tool call payloads).
 */
export declare const youtubeExtraModule: IntegrationModule;
