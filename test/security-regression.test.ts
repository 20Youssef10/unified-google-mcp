import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { assertSafeRtdbUrl } from '../src/integrations/firebase/rtdb.js';
import { assertSafeVertexInputs } from '../src/integrations/cloud/cloud-ai.js';
import { buildDiscoveryDocUrl } from '../src/discovery/discovery-engine.js';
import { McpTaskManager, createTasksModule } from '../src/server/tasks.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { createMetaModule } from '../src/server/meta-module.js';
import { ResourceSubscriptionTracker } from '../src/server/resources.js';
import { createProxyModule } from '../src/integrations/mcp-proxy/proxy-module.js';
import { createGeminiExtraModule } from '../src/integrations/ai/gemini-extra.js';
import { OAuthAuthorizationServer } from '../src/auth/authorization-server.js';
import { scopeSatisfiedBy, SCOPE_PRESETS } from '../src/auth/types.js';
import { startHttpServer } from '../src/transport/http.js';
import type { ExecutionContext, ToolDefinition } from '../src/integrations/types.js';

const logger = createLogger({ level: 'silent' });

function expectPlatformError(fn: () => unknown, code: string): void {
  try {
    fn();
    expect.fail(`expected McpPlatformError ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(McpPlatformError);
    expect((err as McpPlatformError).code).toBe(code);
  }
}

// ---------------------------------------------------------------------------
// P0-1 (SEC-001) — Firebase RTDB databaseUrl SSRF guard
// ---------------------------------------------------------------------------
describe('SEC-001 — Firebase RTDB databaseUrl allowlist', () => {
  it('accepts genuine Firebase RTDB instance URLs', () => {
    expect(assertSafeRtdbUrl('https://mydb-default-rtdb.firebaseio.com').hostname).toBe('mydb-default-rtdb.firebaseio.com');
    expect(assertSafeRtdbUrl('https://mydb-default-rtdb.asia-southeast1.firebasedatabase.app').hostname).toBe(
      'mydb-default-rtdb.asia-southeast1.firebasedatabase.app',
    );
  });

  it('rejects attacker hosts, plaintext, userinfo, query and fragments', () => {
    for (const bad of [
      'https://evil.example', // arbitrary HTTPS host
      'http://mydb-default-rtdb.firebaseio.com', // plaintext
      'http://127.0.0.1:8080', // loopback
      'http://169.254.169.254', // cloud metadata service
      'https://user@db.firebaseio.com', // userinfo smuggling
      'https://mydb.firebaseio.com?x=1', // query
      'https://mydb.firebaseio.com#frag', // fragment
      'https://attacker.example/firebaseio.com', // path forgery
    ]) {
      expectPlatformError(() => assertSafeRtdbUrl(bad), 'INVALID_ARGUMENT');
    }
  });
});

// ---------------------------------------------------------------------------
// P0-2 (SEC-002) — Vertex AI streaming URL interpolation guard
// ---------------------------------------------------------------------------
describe('SEC-002 — Vertex AI region/project/model allowlists', () => {
  it('accepts normal inputs', () => {
    expect(() => assertSafeVertexInputs('us-central1', 'my-project-42', 'gemini-2.0-flash')).not.toThrow();
    expect(() => assertSafeVertexInputs('global', '123456789012', 'textembedding-004')).not.toThrow();
  });

  it('rejects crafted region/project/model values that could steer the URL', () => {
    for (const [region, project, model] of [
      ['evil.example#', 'my-project-42', 'gemini-2.0-flash'],
      ['us-central1/../../..', 'my-project-42', 'gemini-2.0-flash'],
      ['us-central1', 'my-project@evil.example#', 'gemini-2.0-flash'],
      ['us-central1', 'my project', 'gemini-2.0-flash'],
      ['us-central1', 'my-project-42', '../../other-endpoint'],
      ['us-central1', 'my-project-42', 'gemini#evil'],
      ['', 'my-project-42', 'gemini-2.0-flash'],
    ] as const) {
      expectPlatformError(() => assertSafeVertexInputs(region, project, model), 'INVALID_ARGUMENT');
    }
  });
});

// ---------------------------------------------------------------------------
// P0-3 (SEC-006) — Discovery apiName SSRF + version cache path traversal
// ---------------------------------------------------------------------------
describe('SEC-006 — Discovery apiName/version validation', () => {
  it('builds a canonical *.googleapis.com URL for valid names', () => {
    expect(buildDiscoveryDocUrl('gmail', 'v1')).toBe('https://gmail.googleapis.com/$discovery/rest?version=v1');
    expect(buildDiscoveryDocUrl('customsearch', 'v1beta')).toContain('customsearch.googleapis.com');
  });

  it('rejects apiNames that redirect the host and versions that traverse paths', () => {
    expectPlatformError(() => buildDiscoveryDocUrl('evil.example#', 'v1'), 'INVALID_ARGUMENT');
    expectPlatformError(() => buildDiscoveryDocUrl('gmail/..', 'v1'), 'INVALID_ARGUMENT');
    expectPlatformError(() => buildDiscoveryDocUrl('gmail', '../../package'), 'INVALID_ARGUMENT');
    expectPlatformError(() => buildDiscoveryDocUrl('gmail', 'v1&x=1'), 'INVALID_ARGUMENT');
    expectPlatformError(() => buildDiscoveryDocUrl('gmail', 'v1#frag'), 'INVALID_ARGUMENT');
  });
});

// ---------------------------------------------------------------------------
// P0-4 (SEC-004) — McpTaskManager account isolation
// ---------------------------------------------------------------------------
describe('SEC-004 — MCP task account isolation', () => {
  const lroTool: ToolDefinition<any> = {
    name: 'google_vertex_create_batch_prediction_job',
    service: 'cloud_vertex',
    title: 'Create Batch Prediction Job',
    description: 'test LRO tool',
    inputSchema: z.object({}),
    requiredScopes: [],
    riskLevel: 'write',
    tier: 'extended',
    handler: async () => ({}),
  };

  function makeManager() {
    return new McpTaskManager(logger);
  }

  it('list()/poll()/cancel() never cross account boundaries', async () => {
    const tasks = makeManager();
    const handle = tasks.onCreateResult(lroTool, 'alice', {
      job: 'projects/p/locations/l/batchPredictionJobs/1',
    });
    expect(handle).toBeTruthy();

    // alice sees her task; bob sees nothing.
    expect(tasks.list('alice').count).toBe(1);
    expect(tasks.list('bob').count).toBe(0);
    // Single-user (no filter) mode still lists everything.
    expect(tasks.list().count).toBe(1);

    const engine = new ExecutionEngine({
      registry: new ToolRegistry({ policy: { readOnly: false, requireConfirmation: false } }),
      logger,
      getAuthClient: async () => {
        throw new Error('must not be reached');
      },
    });
    // bob cannot poll or cancel alice's task: returns undefined, engine untouched.
    await expect(tasks.poll(handle!.taskId, engine, 'bob')).resolves.toBeUndefined();
    await expect(tasks.cancel(handle!.taskId, engine, 'bob')).resolves.toBeUndefined();
    // alice can (the engine will fail with a benign NOT_FOUND, not an account leak).
    const polled = await tasks.poll(handle!.taskId, engine, 'alice');
    expect(polled?.accountId).toBe('alice');
  });

  it('the google_task_* tools scope by ctx.accountId', async () => {
    const tasks = makeManager();
    const pollCalls: string[] = [];
    const engine = new ExecutionEngine({
      registry: new ToolRegistry({ policy: { readOnly: false, requireConfirmation: false } }),
      logger,
      getAuthClient: async () => {
        throw new Error('unused');
      },
    });
    const module = createTasksModule({
      tasks,
      getEngine: () =>
        ({
          execute: async (req: { toolName: string }) => {
            pollCalls.push(req.toolName);
            return { ok: true, data: {} };
          },
        } as unknown as ExecutionEngine),
    });
    const listTool = module.tools.find((t) => t.name === 'google_task_list')!;
    const getTool = module.tools.find((t) => t.name === 'google_task_get')!;
    const cancelTool = module.tools.find((t) => t.name === 'google_task_cancel')!;

    const handle = tasks.onCreateResult(lroTool, 'alice', { job: 'projects/p/locations/l/batchPredictionJobs/2' });
    const baseCtx = {
      accountId: 'alice',
      requestId: 'r',
      logger,
      confirmed: true,
      abortSignal: new AbortController().signal,
      getAuthClient: async () => ({}) as never,
    } as unknown as ExecutionContext;

    const bobList = await listTool.handler({} as never, { ...baseCtx, accountId: 'bob' } as ExecutionContext);
    expect(bobList).toMatchObject({ count: 0 });

    const bobGet = await getTool.handler({ taskId: handle!.taskId } as never, { ...baseCtx, accountId: 'bob' } as ExecutionContext);
    expect(bobGet).toMatchObject({ error: 'NOT_FOUND' });

    const bobCancel = await cancelTool.handler({ taskId: handle!.taskId } as never, { ...baseCtx, accountId: 'bob' } as ExecutionContext);
    expect(bobCancel).toMatchObject({ error: 'NOT_FOUND' });
    expect(pollCalls).toHaveLength(0); // bob never triggered a poll of alice's job
    void engine;
  });
});

// ---------------------------------------------------------------------------
// P0-5 (SEC-005) — proxy confirmation gate + fixed scopes
// ---------------------------------------------------------------------------
describe('SEC-005 — google_proxy_call_tool confirmation gate & scope binding', () => {
  it('is classified external_send (blocked by READ_ONLY and gated by REQUIRE_CONFIRMATION)', async () => {
    const mod = createProxyModule();
    const call = mod.tools.find((t) => t.name === 'google_proxy_call_tool')!;
    expect(call.riskLevel).toBe('external_send');

    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: false } });
    registry.registerModule(mod);
    expect(registry.getTool('google_proxy_call_tool')).toBeUndefined(); // READ_ONLY filters it out

    const rwRegistry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    rwRegistry.registerModule(mod);
    const engine = new ExecutionEngine({ registry: rwRegistry, logger, getAuthClient: async () => ({}) as never });
    await expect(
      engine.execute({
        toolName: 'google_proxy_call_tool',
        rawArgs: { server: 'gmail', tool: 'x' },
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
  });

  it('accepts no caller-supplied OAuth scopes on either proxy tool', () => {
    const mod = createProxyModule();
    for (const tool of mod.tools) {
      const schema = tool.inputSchema as unknown as z.ZodObject;
      expect(Object.keys(schema.shape)).not.toContain('scopes');
    }
  });
});

// ---------------------------------------------------------------------------
// P1-3 (BUG-001) — OAuth scope implication matching
// ---------------------------------------------------------------------------
describe('BUG-001 — scope implication semantics', () => {
  const asSet = (scopes: readonly string[]) => new Set(scopes);

  it('broader write scopes satisfy the .readonly scopes they cover', () => {
    const WORKSPACE_RW = SCOPE_PRESETS['workspace-rw']!.scopes;
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/documents.readonly', asSet(WORKSPACE_RW))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/spreadsheets.readonly', asSet(WORKSPACE_RW))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/presentations.readonly', asSet(WORKSPACE_RW))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/calendar.readonly', asSet(WORKSPACE_RW))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/tasks.readonly', asSet(WORKSPACE_RW))).toBe(true);

    const GCP_RO = SCOPE_PRESETS['gcp-platform-read']!.scopes;
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/bigquery.readonly', asSet(GCP_RO))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/devstorage.read_only', asSet(GCP_RO))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/logging.read', asSet(GCP_RO))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/monitoring.read', asSet(GCP_RO))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/pubsub.readonly', asSet(GCP_RO))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/cloud-platform.read-only', asSet(GCP_RO))).toBe(true);

    const FIREBASE_ADMIN = SCOPE_PRESETS['firebase-admin']!.scopes;
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.readonly', asSet(FIREBASE_ADMIN))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.database.readonly', asSet(FIREBASE_ADMIN))).toBe(true);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/cloud-platform.read-only', asSet(FIREBASE_ADMIN))).toBe(true);
  });

  it('unrelated scopes are still denied (no over-broad implication)', () => {
    // workspace-rw intentionally includes drive.readonly (C-01): the
    // drive-extra read tools require it. Keep the "unrelated" check with a
    // scope that genuinely has no business being granted there.
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/youtube.readonly', asSet(SCOPE_PRESETS['workspace-rw']!.scopes))).toBe(false);
    expect(scopeSatisfiedBy('https://www.googleapis.com/auth/gmail.readonly', asSet(SCOPE_PRESETS['youtube-read']!.scopes))).toBe(false);
  });

  it('everything-ro covers the Cloud read modules via cloud-platform.read-only', () => {
    const EVERYTHING = asSet(SCOPE_PRESETS['everything-ro']!.scopes);
    for (const scope of [
      'https://www.googleapis.com/auth/cloud-platform.read-only',
      'https://www.googleapis.com/auth/bigquery.readonly',
      'https://www.googleapis.com/auth/devstorage.read_only',
      'https://www.googleapis.com/auth/firebase.readonly',
    ]) {
      expect(scopeSatisfiedBy(scope, EVERYTHING)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// P1-1 / P2-1 / P2-4 (SEC-003/008/010/011) — OAuth authorization server
// ---------------------------------------------------------------------------
const CODE_VERIFIER = 'v'.repeat(48);
const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER, 'ascii').digest().toString('base64url');
const CLIENT_STATE = 'client-state-1234567890';

function makeAS(extra: Record<string, unknown> = {}) {
  const exchanges: Array<{ alias: string; code: string }> = [];
  const server = new OAuthAuthorizationServer({
    baseUrl: 'http://127.0.0.1:8080',
    googleScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    accessTokenTtlSeconds: 3600,
    logger,
    googleRelay: {
      createAuthorizationUrl: async (_scopes: readonly string[], state: string) => ({ url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`, codeVerifier: 'google-verifier-1' }),
      exchangeCode: async (alias: string, code: string) => {
        exchanges.push({ alias, code });
        return {};
      },
    },
    ...extra,
  });
  return { server, exchanges };
}

async function driveToCode(server: OAuthAuthorizationServer, clientId: string): Promise<string> {
  const authorize = await server.authorize(
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      state: CLIENT_STATE,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
    }),
  );
  const googleState = new URL(authorize.redirectUrl!).searchParams.get('state') as string;
  const callback = await server.googleCallback(new URLSearchParams({ state: googleState, code: 'google-code-1' }));
  return new URL(callback.redirectUrl!).searchParams.get('code') as string;
}

describe('SEC-003 — OAuth AS client/token isolation', () => {
  it('two distinct clients with the same client_name never share a token-store alias', async () => {
    const { server, exchanges } = makeAS();
    // NOTE (v0.7.1): both clients register the redirect URI that driveToCode
    // presents — the original '/cb' & '/cb2' values failed RFC 6749 exact
    // redirect matching and made the helper's `new URL(redirectUrl)` throw
    // (latent v0.7.0 test bug, never caught because the suite could not run
    // in the audit sandbox).
    const first = server.registerClient({ redirect_uris: ['https://client.example/callback'], client_name: 'Same Name' });
    const second = server.registerClient({ redirect_uris: ['https://client.example/callback'], client_name: 'Same Name' });
    const firstId = (first.json as Record<string, string>).client_id;
    const secondId = (second.json as Record<string, string>).client_id;

    await driveToCode(server, firstId);
    await driveToCode(server, secondId);
    const aliases = exchanges.map((e) => e.alias);
    expect(aliases[0]).not.toBe(aliases[1]);
    expect(aliases.every((a) => /^oauth-[0-9a-f]{12}$/.test(a))).toBe(true);
  });

  it('rejects unauthenticated overwrites of an existing unsigned CIMD client', async () => {
    const { server } = makeAS();
    const create = await server.registerClientMetadata({
      client_id: 'cimd-client-01',
      redirect_uris: ['https://client.example/callback'],
      client_name: 'Unsigned CIMD Client',
    });
    expect(create.status).toBe(201);

    // Hijack attempt: same client_id, swapped redirect_uris, no proof of ownership.
    const hijack = await server.registerClientMetadata({
      client_id: 'cimd-client-01',
      redirect_uris: ['https://attacker.example/callback'],
      client_name: 'Attacker',
    });
    expect(hijack.status).toBe(401);
    expect((hijack.json as Record<string, string>).error).toBe('invalid_client_metadata');
    // The original document is untouched.
    const doc = server.clientMetadataDocument('cimd-client-01');
    expect((doc.json as Record<string, unknown>).redirect_uris).toEqual(['https://client.example/callback']);
  });

  it('rejects redirect URIs with fragments or credentials', () => {
    const { server } = makeAS();
    expect(server.registerClient({ redirect_uris: ['https://client.example/cb#fragment'] }).json).toMatchObject({
      error: 'invalid_redirect_uri',
    });
    expect(server.registerClient({ redirect_uris: ['https://user:pass@client.example/cb'] }).json).toMatchObject({
      error: 'invalid_redirect_uri',
    });
    expect(server.registerClient({ redirect_uris: ['http://user@127.0.0.1/cb'] }).json).toMatchObject({
      error: 'invalid_redirect_uri',
    });
    expect(server.registerClient({ redirect_uris: ['http://127.0.0.1:54321/cb'] }).status).toBe(201);
  });

  it('never persists plaintext client secrets or raw tokens in the snapshot', () => {
    const { server } = makeAS();
    const response = server.registerClient({
      redirect_uris: ['https://client.example/callback'],
      token_endpoint_auth_method: 'client_secret_post',
      client_name: 'Confidential',
    });
    const secret = (response.json as Record<string, string>).client_secret as string;
    expect(secret).toBeTruthy();
    const snapshot = JSON.stringify(server.snapshot());
    expect(snapshot).not.toContain(secret);
    expect(snapshot).not.toContain('"clientSecret"');
  });

  it('purges cached account data when an authorization code is replayed', async () => {
    const purged: string[] = [];
    const { server } = makeAS({ onTokensRevoked: (alias: string) => purged.push(alias) });
    const registered = server.registerClient({ redirect_uris: ['https://client.example/callback'] });
    const clientId = (registered.json as Record<string, string>).client_id;
    const code = await driveToCode(server, clientId);
    const creds = { clientId, clientSecret: undefined };
    const first = server.token({ grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER }, creds);
    expect(first.status).toBe(200);

    server.token({ grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER }, creds);
    expect(purged).toHaveLength(1);
    expect(purged[0]).toMatch(/^oauth-[0-9a-f]{12}$/);
  });

  it('refresh tokens rotate: the old one dies and its replay revokes the family', async () => {
    const { server } = makeAS();
    const registered = server.registerClient({ redirect_uris: ['https://client.example/callback'] });
    const clientId = (registered.json as Record<string, string>).client_id;
    const creds = { clientId, clientSecret: undefined };
    const code = await driveToCode(server, clientId);
    const first = server.token({ grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER }, creds) as { json: Record<string, string> };
    const refreshToken = first.json.refresh_token as string;

    const refreshed = server.token({ grant_type: 'refresh_token', refresh_token: refreshToken }, creds) as { json: Record<string, string> };
    expect((refreshed as unknown as { status: number }).status).toBe(200);
    expect(refreshed.json.refresh_token).not.toBe(refreshToken); // rotated
    const newAccess = refreshed.json.access_token as string;

    // Replaying the rotated-away token revokes the family.
    const replay = server.token({ grant_type: 'refresh_token', refresh_token: refreshToken }, creds) as { json: Record<string, string> };
    expect(replay.json.error).toBe('invalid_grant');
    expect(server.authenticate(newAccess)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// P2-3 (BUG-003) — resource subscription account scoping
// ---------------------------------------------------------------------------
describe('BUG-003 — ResourceSubscriptionTracker account scoping', () => {
  it('urisForService never crosses accounts', () => {
    const tracker = new ResourceSubscriptionTracker({ server: {} } as never);
    tracker.subscribe('alice-session', 'gmail://threads/t1', 'alice');
    tracker.subscribe('bob-session', 'gmail://threads/t2', 'bob');
    tracker.subscribe('bob-session', 'gs://bucket/obj', 'bob');

    expect(tracker.urisForService('gmail', 'alice')).toEqual(['gmail://threads/t1']);
    expect(tracker.urisForService('gmail', 'bob')).toEqual(['gmail://threads/t2']);
    expect(tracker.urisForService('gmail')).toHaveLength(2); // unscoped (single-user mode)
    expect(tracker.urisForService('cloud_storage', 'alice')).toEqual([]);

    tracker.clearSession('bob-session');
    expect(tracker.urisForService('gmail', 'bob')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// P2-4 (BUG-005) — Gemini Files API path traversal
// ---------------------------------------------------------------------------
describe('BUG-005 — gemini fileUri path traversal', () => {
  it('rejects traversal payloads and accepts exactly one safe segment', async () => {
    const mod = createGeminiExtraModule(vi.fn() as unknown as typeof fetch, 'test-key');
    const tool = mod.tools.find((t) => t.name === 'google_gemini_get_file')!;
    const schema = tool.inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } };
    expect(schema.safeParse({ fileUri: 'files/abc-123_45' }).success).toBe(true);
    expect(schema.safeParse({ fileUri: 'files/../../other-endpoint' }).success).toBe(false);
    expect(schema.safeParse({ fileUri: 'files/a/b' }).success).toBe(false);
    expect(schema.safeParse({ fileUri: 'files/..%2Fsecret' }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// DEAD-001 — google_meta_invoke_tool self-recursion guard
// ---------------------------------------------------------------------------
describe('Facade self-recursion guard', () => {
  it('rejects invoking google_meta_invoke_tool through itself', async () => {
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: false } });
    registry.registerModule(createMetaModule(registry, { getEngine: () => new ExecutionEngine({ registry, logger, getAuthClient: async () => ({}) as never }) }));
    const facade = registry.getTool('google_meta_invoke_tool')!;
    const result = await facade.handler(
      { tool: 'google_meta_invoke_tool', args: {} } as never,
      { accountId: 'default', requestId: 'r', logger, confirmed: true, abortSignal: new AbortController().signal, getAuthClient: async () => ({}) as never } as unknown as ExecutionContext,
    );
    expect(result).toMatchObject({ error: 'INVALID_ARGUMENT' });
  });
});

// ---------------------------------------------------------------------------
// P1-2 (SEC-007) — OAuth routes behind the rate limiter (HTTP integration)
// ---------------------------------------------------------------------------
describe('SEC-007 — OAuth HTTP endpoints are rate limited', () => {
  it('throttles a flood of /oauth/register and /oauth/token requests with 429', async () => {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_OAUTH_SERVER_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'test-oauth-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'test-oauth-client-secret',
      GOOGLE_MCP_MASTER_KEY: 'a-very-strong-master-key-1234',
      MCP_RATE_LIMIT_RPM: '5',
      READ_ONLY: 'true',
    });
    const server = await startHttpServer({ ...config, PORT: 0 } as never, createLogger({ level: 'silent' }));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('no port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      let saw429 = false;
      for (let i = 0; i < 8; i += 1) {
        const res = await fetch(`${base}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ redirect_uris: ['https://client.example/callback'] }),
        });
        if (res.status === 429) {
          saw429 = true;
          break;
        }
        expect([201, 400]).toContain(res.status);
      }
      expect(saw429).toBe(true);

      const throttled = await fetch(`${base}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&refresh_token=unknown-token',
      });
      expect(throttled.status).toBe(429);
      expect(throttled.headers.get('retry-after')).toBeTruthy();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// Config sanity for the release
// ---------------------------------------------------------------------------
describe('v0.7.0 — release config sanity', () => {
  it('rate limiter honours a tiny RPM and blocks the 6th request', async () => {
    const { RateLimiter } = await import('../src/security/rate-limiter.js');
    const limiter = new RateLimiter({ requestsPerMinute: 5 });
    for (let i = 0; i < 5; i += 1) expect(limiter.consume('subject-1').allowed).toBe(true);
    const sixth = limiter.consume('subject-1');
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('MCP_HTTP_PUBLIC_URL trailing slashes are normalised away', async () => {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_BEARER_TOKEN: 'top-secret-token-long-enough-32chars',
      MCP_HTTP_PUBLIC_URL: 'https://public.example.com/',
      READ_ONLY: 'true',
    });
    const server = await startHttpServer({ ...config, PORT: 0 } as never, createLogger({ level: 'silent' }));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('no port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const res = await fetch(`${base}/.well-known/oauth-protected-resource`);
      const metadata = (await res.json()) as { resource: string };
      // resource must point at the MCP endpoint and never carry // artifacts.
      expect(metadata.resource).toBe('https://public.example.com/mcp');
      expect(metadata.resource).not.toContain('//mcp');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
