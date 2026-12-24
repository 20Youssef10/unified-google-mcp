/**
 * P2-12 — single source of truth for expected tool counts.
 * Computes the counts directly from the built registry for a given posture, so
 * adding a tool never requires editing literals in three smoke scripts and the
 * documentation.
 */
import { loadConfig } from '../dist/config/env.js';
import { createLogger } from '../dist/logging/logger.js';
import { createSharedPlatform, registerApprovedDiscoveryTools } from '../dist/server/create-server.js';

export async function deriveCounts(env = {}) {
  const config = loadConfig(env);
  const logger = createLogger({ level: 'silent' });
  const shared = createSharedPlatform({ config, logger });
  await registerApprovedDiscoveryTools(shared, config);
  const tools = shared.registry.listTools();
  const byRisk = {};
  for (const tool of tools) {
    byRisk[tool.riskLevel] = (byRisk[tool.riskLevel] ?? 0) + 1;
  }
  return {
    total: tools.length,
    modules: shared.registry.listModules().length,
    byRisk,
    readOnly: config.READ_ONLY,
  };
}

// CLI mode: `node scripts/derive-counts.mjs [json]` prints all standard postures.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const defaultReadOnly = await deriveCounts({ READ_ONLY: 'true', LOG_LEVEL: 'error' });
  const defaultWrite = await deriveCounts({ READ_ONLY: 'false', LOG_LEVEL: 'error' });
  const optIns = await deriveCounts({
    READ_ONLY: 'false',
    LOG_LEVEL: 'error',
    MCP_CLOUD_SECRET_WRITE: 'true',
    MCP_CLOUD_IAM_KEY_WRITE: 'true',
    MCP_FIREBASE_CRASHLYTICS_ALPHA: 'true',
  });
  console.log(JSON.stringify({ defaultReadOnly, defaultWrite, optIns }, null, 2));
}
