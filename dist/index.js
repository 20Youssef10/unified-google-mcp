#!/usr/bin/env node
import { loadConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { startStdioServer } from './transport/stdio.js';
import { startHttpServer } from './transport/http.js';
import { runAuthCli } from './cli/auth.js';
import { runDiscoveryCli } from './cli/discovery.js';
async function main() {
    const args = process.argv.slice(2);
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
    }
    else {
        await startStdioServer(config, logger);
    }
}
main().catch((error) => {
    process.stderr.write(`Fatal startup error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exit(1);
});
//# sourceMappingURL=index.js.map