/**
 * Portable `npm run start:http` launcher: sets MCP_TRANSPORT=http without
 * POSIX-only inline env syntax (`MCP_TRANSPORT=http node ...`), so the script
 * also works on Windows shells.
 */
process.env.MCP_TRANSPORT = 'http';
await import('../dist/index.js');
