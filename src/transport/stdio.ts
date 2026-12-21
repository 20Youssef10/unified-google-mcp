import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
import { buildMcpServer, createSharedPlatform, registerApprovedDiscoveryTools } from '../server/create-server.js';

export async function startStdioServer(config: AppConfig, logger: AppLogger): Promise<{ close: () => Promise<void> }> {
  const shared = createSharedPlatform({ config, logger });
  const discoveryCount = await registerApprovedDiscoveryTools(shared, config);
  logger.info(
    { transport: 'stdio', tools: shared.registry.listTools().length, discoveryTools: discoveryCount, readOnly: config.READ_ONLY },
    'Starting Unified Google Ecosystem MCP Server (STDIO)',
  );

  const handle = serveStdio(() => buildMcpServer(shared, { deferredTools: config.MCP_DEFERRED_TOOLS }), {
    onerror: (err: unknown) => logger.error({ err }, 'STDIO transport error'),
  });

  const shutdown = () => {
    logger.info('Shutting down STDIO server');
    const forceTimer = setTimeout(() => {
      logger.flush();
      process.exit(1);
    }, 5_000);
    forceTimer.unref();
    void handle.close().finally(() => {
      clearTimeout(forceTimer);
      logger.flush();
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return handle;
}
