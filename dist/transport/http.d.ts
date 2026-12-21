import { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
/**
 * Zero-framework Streamable HTTP server built on Node.js built-in `node:http`
 * and `@modelcontextprotocol/node`.
 *
 * Exposes:
 * - `/mcp` — Streamable HTTP MCP endpoint (stateless legacy + 2026 modern era)
 * - `/healthz` — liveness probe
 * - `/.well-known/oauth-protected-resource` — RFC 9728 OAuth 2.1 resource metadata
 *
 * Authentication supports either a single static bearer token or a multi-user
 * token map (MCP_HTTP_BEARER_TOKENS="alias:token,alias2:token2"); each alias
 * binds requests to the stored Google account of that name. Unauthorized
 * requests receive a 401 with WWW-Authenticate so OAuth-capable MCP clients
 * can discover the resource metadata.
 */
export declare function startHttpServer(config: AppConfig, logger: AppLogger): Promise<import("node:http").Server<typeof IncomingMessage, typeof ServerResponse>>;
