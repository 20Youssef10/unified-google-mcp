import { McpServer } from '@modelcontextprotocol/server';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
import type { OAuthManager } from '../auth/oauth-manager.js';
/**
 * MCP resource layer: exposes Google ecosystem entities as browsable MCP
 * resources (static meta resources + URI templates backed by existing read
 * tools through the execution engine) with resource subscriptions.
 *
 * Reads reuse curated read tools, so resources inherit the same policy
 * gates, OAuth scope enforcement, audit trail and retry pipeline as tools.
 */
export interface ResourceDeps {
    engine: ExecutionEngine;
    oauthManager: OAuthManager;
    registry: ToolRegistry;
    /** Resolves the request-scoped account alias (defaults to "default"). */
    resolveAccount: () => string;
}
export declare class ResourceSubscriptionTracker {
    private readonly server;
    private readonly subscriptions;
    constructor(server: McpServer);
    subscribe(sessionKey: string, uri: string): void;
    unsubscribe(sessionKey: string, uri: string): void;
    /** URIs subscribed across all sessions matching a service prefix. */
    urisForService(service: string): string[];
    /** Broadcast resources/updated for every subscribed URI affected by the service. */
    notifyServiceChanged(service: string): Promise<void>;
    registerRequestHandlers(): void;
}
export declare function registerMcpResources(server: McpServer, deps: ResourceDeps): ResourceSubscriptionTracker;
