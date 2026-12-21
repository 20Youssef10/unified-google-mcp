import { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
/**
 * Zero-framework Streamable HTTP server built on Node.js built-in `node:http`
 * and `@modelcontextprotocol/node`. Exposes `/mcp` and `/healthz`.
 */
export declare function startHttpServer(config: AppConfig, logger: AppLogger): Promise<import("node:http").Server<typeof IncomingMessage, typeof ServerResponse>>;
