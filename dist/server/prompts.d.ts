import { McpServer } from '@modelcontextprotocol/server';
import type { OAuthManager } from '../auth/oauth-manager.js';
/**
 * MCP prompt library: reusable, parameterised task recipes that compose the
 * server's tools. Argument autocompletion is wired through `completable()`
 * (account aliases complete from the encrypted token store).
 */
export interface PromptDeps {
    oauthManager: OAuthManager;
}
export declare function registerMcpPrompts(server: McpServer, deps: PromptDeps): void;
