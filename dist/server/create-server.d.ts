import { McpServer } from '@modelcontextprotocol/server';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
import { OAuthManager } from '../auth/oauth-manager.js';
import { AdcAuthManager } from '../auth/adc.js';
import { ToolRegistry } from '../registry/tool-registry.js';
import { ExecutionEngine } from '../engine/execution-engine.js';
import { ResponseCache } from '../security/response-cache.js';
export declare const SERVER_VERSION = "0.5.0";
/** Change-event notifier facade (modern subscriptions/listen bus on HTTP). */
export interface PlatformChangeNotifier {
    toolsChanged(): void;
    resourcesChanged(): void;
    resourceUpdated(uri: string): void;
    promptsChanged?(): void;
}
export interface SharedPlatform {
    registry: ToolRegistry;
    engine: ExecutionEngine;
    oauthManager: OAuthManager;
    adcManager: AdcAuthManager;
    readonly responseCache: ResponseCache;
    setChangeNotifier(notifier: PlatformChangeNotifier | undefined): void;
    getChangeNotifier(): PlatformChangeNotifier | undefined;
    notifyToolsChanged(): void;
}
export interface PlatformRuntime extends SharedPlatform {
    server: McpServer;
}
export interface CreatePlatformOptions {
    config: AppConfig;
    logger: AppLogger;
    fetchFn?: typeof fetch;
}
export declare function createSharedPlatform(options: CreatePlatformOptions): SharedPlatform;
export declare function buildMcpServer(shared: SharedPlatform): McpServer;
export declare function createPlatform(options: CreatePlatformOptions): PlatformRuntime;
export declare function registerApprovedDiscoveryTools(shared: SharedPlatform, config: AppConfig, fetchFn?: typeof fetch): Promise<number>;
