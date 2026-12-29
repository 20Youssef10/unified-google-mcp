#!/usr/bin/env node
import { loadConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { startStdioServer } from './transport/stdio.js';
import { startHttpServer } from './transport/http.js';
import { runAuthCli } from './cli/auth.js';
import { runDiscoveryCli } from './cli/discovery.js';
import { runClientsCli, runDoctorCli, runSetup } from './cli/setup.js';
import { SERVER_VERSION } from './version.js';

const CLI_HELP = [
  `Unified Google Ecosystem MCP Server (v${SERVER_VERSION})`,
  '',
  'Usage:',
  '  unified-google-mcp [serve] [--transport stdio|http] [--host <host>] [--port <port>] [--log-level <level>] [--deferred-tools] [--read-only|--allow-writes]',
  '                                              Start MCP server (STDIO by default; --transport http for Streamable HTTP)',
  '  unified-google-mcp setup --client <id> [--scope project|user] [--transport stdio|http] [--write] [--print] [--local] [--no-secrets]',
  '                                              Generate or write MCP client configuration (run "clients" for ids)',
  '  unified-google-mcp clients [--json]         List supported coding agents / MCP clients and config paths',
  '  unified-google-mcp doctor [--json] [--http-url <url>] [--client <id>]',
  '                                              Diagnose Node, config, credentials, token store and optional HTTP health',
  '  unified-google-mcp auth <login|list|presets|revoke> [options]   Manage OAuth accounts and scope presets',
  '  unified-google-mcp discovery <list|inspect|manifest> ...         Inspect Google Discovery APIs / manifest',
  '  unified-google-mcp --version, -v            Print version and exit',
  '  unified-google-mcp --help, -h, help         Show this help and exit',
  '',
  'Quick start:',
  '  npx -y unified-google-mcp@latest setup --client cursor --write',
  '  npx -y unified-google-mcp@latest auth login --preset workspace-read',
  '  npx -y unified-google-mcp@latest doctor',
  '',
  'Alternative binary alias: google-ecosystem-mcp',
  'Documentation: https://github.com/20Youssef10/unified-google-mcp',
].join('\n');

function parseServeFlags(argv: readonly string[]): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const next = argv[i + 1];
    if (arg === '--transport' && next) {
      if (next !== 'stdio' && next !== 'http') throw new Error('--transport must be "stdio" or "http".');
      overrides.MCP_TRANSPORT = next;
      i += 1;
    } else if (arg === '--http') {
      overrides.MCP_TRANSPORT = 'http';
    } else if (arg === '--stdio') {
      overrides.MCP_TRANSPORT = 'stdio';
    } else if (arg === '--host' && next) {
      overrides.HOST = next;
      i += 1;
    } else if (arg === '--port' && next) {
      overrides.PORT = next;
      i += 1;
    } else if (arg === '--log-level' && next) {
      overrides.LOG_LEVEL = next;
      i += 1;
    } else if (arg === '--deferred-tools') {
      overrides.MCP_DEFERRED_TOOLS = 'true';
    } else if (arg === '--read-only') {
      overrides.READ_ONLY = 'true';
    } else if (arg === '--allow-writes') {
      overrides.READ_ONLY = 'false';
    } else if (arg.length > 0 && arg.startsWith('--')) {
      throw new Error(`Unknown server flag "${arg}". Run "unified-google-mcp --help" for usage.`);
    }
  }
  return overrides;
}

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
  if (args[0] === 'clients') {
    runClientsCli(args.slice(1));
    return;
  }
  if (args[0] === 'setup') {
    runSetup(args.slice(1));
    return;
  }
  if (args[0] === 'doctor') {
    await runDoctorCli(args.slice(1));
    return;
  }

  const serveArgs = args[0] === 'serve' ? args.slice(1) : args;
  const overrides = parseServeFlags(serveArgs);
  const config = loadConfig({ ...process.env, ...overrides });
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
