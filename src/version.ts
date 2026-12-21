import pkg from '../package.json' with { type: 'json' };

/**
 * Single source of truth for the server version. Read from package.json (via
 * an import attribute) so serverInfo.version reported to MCP clients can
 * never drift from the release version again (MED-007: SERVER_VERSION was
 * hardcoded to '0.6.1' while package.json was already 0.7.0).
 */
export const SERVER_VERSION: string = pkg.version;
