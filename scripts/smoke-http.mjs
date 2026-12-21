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
    MCP_HTTP_BEARER_TOKENS: 'alice:smoke-token-alice-123456,bob:smoke-token-bob-654321',
    MCP_HTTP_PUBLIC_URL: 'http://127.0.0.1:0',
    MCP_HTTP_OAUTH_SERVER_ENABLED: 'true',
    GOOGLE_OAUTH_CLIENT_ID: 'smoke-oauth-client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'smoke-oauth-client-secret-0123456789',
    GOOGLE_MCP_MASTER_KEY: 'smoke-master-key-0123456789abcdef',
    GOOGLE_MCP_TOKEN_STORE_PATH: './.data/smoke-tokens.enc.json',
    GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:0/oauth/callback/google',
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

// OAuth 2.1 protected-resource metadata (RFC 9728)
const metadata = await fetch(`${base}/.well-known/oauth-protected-resource`);
const metadataBody = await metadata.json().catch(() => ({}));
console.log('RESOURCE_METADATA_STATUS:', metadata.status);
console.log('RESOURCE_METADATA_RESOURCE:', typeof metadataBody.resource === 'string');

// OAuth 2.1 authorization-server surface (RFC 8414 + RFC 7591 + PKCE flow)
const asMetadata = await fetch(`${base}/.well-known/oauth-authorization-server`);
const asBody = await asMetadata.json().catch(() => ({}));
console.log('AS_METADATA_STATUS:', asMetadata.status);
console.log('AS_METADATA_ISSUER:', typeof asBody.issuer === 'string');
console.log('AS_METADATA_PKCE_S256:', Array.isArray(asBody.code_challenge_methods_supported) && asBody.code_challenge_methods_supported.includes('S256'));

const dcr = await fetch(`${base}/oauth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ redirect_uris: ['https://mcp-client.example/callback'], client_name: 'Smoke MCP Client' }),
});
const dcrBody = await dcr.json().catch(() => ({}));
console.log('DCR_STATUS:', dcr.status);
console.log('DCR_CLIENT_ID:', typeof dcrBody.client_id === 'string' && dcrBody.client_id.startsWith('mcp-'));

const authorize = await fetch(`${base}/oauth/authorize?client_id=${encodeURIComponent(dcrBody.client_id)}&redirect_uri=${encodeURIComponent('https://mcp-client.example/callback')}&response_type=code&state=smoke-state-123456&code_challenge=smoke-challenge-0123456789abcdef0123456789abcdef0123&code_challenge_method=S256`, { redirect: 'manual' });
console.log('AUTHORIZE_STATUS:', authorize.status);
console.log('AUTHORIZE_RELAYS_TO_GOOGLE:', String(authorize.headers.get('location') ?? '').startsWith('https://accounts.google.com/'));

const tokenWrongGrant = await fetch(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: 'grant_type=client_credentials&client_id=x',
});
console.log('TOKEN_UNSUPPORTED_GRANT:', tokenWrongGrant.status, (await tokenWrongGrant.json().catch(() => ({}))).error);

// Wrong per-user token must be rejected with 401
const badToken = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-token-000000000' }, body: '{}' });
console.log('BAD_TOKEN_STATUS:', badToken.status);

// Multi-user bearer-authenticated MCP client (alias "alice")
const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  requestInit: { headers: { authorization: 'Bearer smoke-token-alice-123456' } },
});
const client = new Client({ name: 'http-smoke', version: '0.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
console.log('HTTP_TOOL_COUNT:', tools.length);
const health = await client.callTool({ name: 'google_meta_health', arguments: {} });
console.log('HTTP_HEALTH_OK:', health.structuredContent?.data?.status);
const gmail = await client.callTool({ name: 'google_gmail_search_messages', arguments: { query: 'x' } });
console.log('HTTP_GMAIL_FAIL_CLOSED:', gmail.structuredContent?.code);

// Protocol surfaces over HTTP
const resources = await client.listResources();
console.log('HTTP_RESOURCE_COUNT:', resources.resources.length);
const prompts = await client.listPrompts();
console.log('HTTP_PROMPT_COUNT:', prompts.prompts.length);
const rendered = await client.getPrompt({ name: 'cloud-project-audit', arguments: { project: 'p1' } });
console.log('HTTP_PROMPT_RENDERS:', JSON.stringify(rendered).includes('google_cloud_project_inventory'));

// Progress reporting path: supply a progressToken and read a meta resource through resources/read
const read = await client.readResource({ uri: 'google://meta/tools' });
console.log('HTTP_READ_RESOURCE_OK:', read.contents.length > 0);
await client.close();
child.kill('SIGTERM');
process.exit(0);
