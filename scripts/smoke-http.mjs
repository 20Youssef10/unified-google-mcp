/** HTTP smoke: boots the Streamable HTTP server and drives initialize/tools/list/call over HTTP. */
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { spawn } from 'node:child_process';

const PORT = String(8123 + Math.floor(Math.random() * 100));
const child = spawn(process.execPath, ['dist/index.js'], {
  env: {
    ...process.env,
    MCP_TRANSPORT: 'http',
    PORT,
    HOST: '127.0.0.1',
    MCP_HTTP_BEARER_TOKEN: 'smoke-token-abcdef123456',
    READ_ONLY: 'false',
    LOG_LEVEL: 'error',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += d; });

// wait for readiness
const base = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 40; i++) {
  try {
    const h = await fetch(`${base}/healthz`);
    if (h.ok) { up = true; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
console.log('SERVER_UP:', up);
if (!up) { child.kill('SIGKILL'); process.exit(1); }

// Unauthorized must be 401
const unauth = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
console.log('UNAUTH_STATUS:', unauth.status);

// Bearer-authenticated MCP client
const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  requestInit: { headers: { authorization: 'Bearer smoke-token-abcdef123456' } },
});
const client = new Client({ name: 'http-smoke', version: '0.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
console.log('HTTP_TOOL_COUNT:', tools.length);
const health = await client.callTool({ name: 'google_meta_health', arguments: {} });
console.log('HTTP_HEALTH_OK:', health.structuredContent?.data?.status);
const gmail = await client.callTool({ name: 'google_gmail_search_messages', arguments: { query: 'x' } });
console.log('HTTP_GMAIL_FAIL_CLOSED:', gmail.structuredContent?.code);
await client.close();
child.kill('SIGTERM');
process.exit(0);
