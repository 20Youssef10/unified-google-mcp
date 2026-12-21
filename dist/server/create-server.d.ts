import { McpServer } from '@modelcontextprotocol/server';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
import { OAuthManager } from '../auth/oauth-manager.js';
import { AdcAuthManager } from '../auth/adc.js';
import { ToolRegistry } from '../registry/tool-registry.js';
import { ExecutionEngine } from '../engine/execution-engine.js';
import { ResponseCache } from '../security/response-cache.js';
import { McpTaskManager } from './tasks.js';
export declare const SERVER_VERSION = "0.6.0";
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
    readonly tasks: McpTaskManager;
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
export interface BuildServerOptions {
    /**
     * MCP_DEFERRED_TOOLS: expose only the meta discovery surface over MCP
     * (search / schema / invoke / tasks) — every other tool stays reachable
     * through google_meta_invoke_tool with its normal gates. Cuts the
     * tools/list token footprint from hundreds of schemas to a handful.
     */
    deferredTools?: boolean;
}
export declare function buildMcpServer(shared: SharedPlatform, options?: BuildServerOptions): McpServer;
export declare function createPlatform(options: CreatePlatformOptions): PlatformRuntime;
export declare function registerApprovedDiscoveryTools(shared: SharedPlatform, config: AppConfig, fetchFn?: typeof fetch): Promise<number>;
