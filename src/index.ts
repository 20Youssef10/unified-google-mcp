#!/usr/bin/env node
import { loadConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { startStdioServer } from './transport/stdio.js';
import { startHttpServer } from './transport/http.js';
import { runAuthCli } from './cli/auth.js';
import { runDiscoveryCli } from './cli/discovery.js';
import { SERVER_VERSION } from './version.js';

const CLI_HELP = [
  `Unified Google Ecosystem MCP Server (v${SERVER_VERSION})`,
  '',
  'Usage:',
  '  unified-google-mcp                          Start MCP server (STDIO by default; MCP_TRANSPORT=http for HTTP)',
  '  unified-google-mcp auth <login|list|presets|revoke> [options]   Manage OAuth accounts and scope presets',
  '  unified-google-mcp discovery <list|inspect|manifest> ...         Inspect Google Discovery APIs / manifest',
  '  unified-google-mcp --version, -v            Print version and exit',
  '  unified-google-mcp --help, -h, help         Show this help and exit',
  '',
  'Alternative binary alias: google-ecosystem-mcp',
  'Documentation: https://github.com/20Youssef10/unified-google-mcp',
].join('\n');

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--version' || args[0] === '-v' || args[0] === 'version') {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args[0] === '--help' || args[0] === '-h' || args[0] === 'help') {
    process.stdout.write(`${CLI_HELP}\n`);
    return;
  }
  if (args[0] === 'auth') {
    await runAuthCli(args.slice(1));
    return;
  }
  if (args[0] === 'discovery') {
    await runDiscoveryCli(args.slice(1));
    return;
  }

  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL });

  if (config.MCP_TRANSPORT === 'http') {
    await startHttpServer(config, logger);
  } else {
    await startStdioServer(config, logger);
  }
}

main().catch((error) => {
  process.stderr.write(`Fatal startup error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
