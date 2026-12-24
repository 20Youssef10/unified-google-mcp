#!/usr/bin/env node
/**
 * P2-1 — measure the per-request McpServer build cost after hoisting the tool
 * blueprint (sorted tool list, wrapped schemas, annotations) into SharedPlatform.
 */
import { loadConfig } from '../dist/config/env.js';
import { createLogger } from '../dist/logging/logger.js';
import { createSharedPlatform, registerApprovedDiscoveryTools, buildMcpServer } from '../dist/server/create-server.js';

const config = loadConfig({ READ_ONLY: 'false', LOG_LEVEL: 'error' });
const logger = createLogger({ level: 'silent' });
const startPlatform = performance.now();
const shared = createSharedPlatform({ config, logger });
await registerApprovedDiscoveryTools(shared, config);
const platformMs = performance.now() - startPlatform;
const toolCount = shared.registry.listTools().length;

// Warm the blueprint before measuring steady-state per-request builds.
buildMcpServer(shared);
const runs = 10;
const start = performance.now();
for (let i = 0; i < runs; i += 1) {
  buildMcpServer(shared);
}
const avgMs = (performance.now() - start) / runs;
console.log(`createSharedPlatform (one-off): ${platformMs.toFixed(1)} ms`);
console.log(`buildMcpServer (${toolCount} tools, avg of ${runs}): ${avgMs.toFixed(1)} ms`);
