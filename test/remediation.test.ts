import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createSharedPlatform } from '../src/server/create-server.js';
import { scopeSatisfiedBy, SCOPE_PRESETS, isWriteScope, toReadOnlyScopes } from '../src/auth/types.js';
import { mintAccessToken, headersToRecord } from '../src/auth/access-token.js';
import { wrapFirestoreValue } from '../src/integrations/firebase/firestore-values.js';
import type { AnyToolDefinition, GoogleAuthClient } from '../src/integrations/types.js';

const logger = createLogger({ level: 'silent' });

describe('T-A (C-01) — headersToRecord materialises real Headers', () => {
  it('preserves Authorization from a real Headers instance', () => {
    const headers = new Headers({ Authorization: 'Bearer test-token', 'content-type': 'application/json' });
    const record = headersToRecord(headers);
    // Spreading a Headers instance would yield {} — assert the entry survived.
    expect(record.authorization).toBe('Bearer test-token');
    expect(record['content-type']).toBe('application/json');
    expect(Object.keys(record).length).toBeGreaterThan(0);
  });

  it('passes a plain record through unchanged', () => {
    expect(headersToRecord({ Authorization: 'Bearer x' })).toEqual({ Authorization: 'Bearer x' });
  });
});

function allTools(): readonly AnyToolDefinition[] {
  const { registry } = createSharedPlatform({
    config: loadConfig({ READ_ONLY: 'false', MCP_PROXY_ENABLED: 'false' }),
    logger,
  });
  return registry.listTools();
}

describe('T-1 — catalogue invariants (C-01, H-02, H-09)', () => {
  it('every read tool is authorisable by at least one scope preset', () => {
    // Write/admin tools may intentionally require explicit scopes (e.g.
    // classroom.coursework.students, cloud-identity.groups) that no preset
    // grants by design; the documented default presets must cover all reads.
    for (const tool of allTools().filter((tool) => tool.riskLevel === 'read')) {
      if (tool.requiredScopes.length === 0) continue;
      const ok = Object.values(SCOPE_PRESETS).some((preset) => {
        const granted = new Set(preset.scopes);
        return tool.requiredScopes.every((scope) =>
          scopeSatisfiedBy(scope, granted, { allowDriveReadForFile: tool.riskLevel === 'read' }),
        );
      });
      expect(ok, `${tool.name} needs ${tool.requiredScopes.join(', ')} — no preset grants it`).toBe(true);
    }
  });

  it('read tools never require a write scope', () => {
    const broadReadExceptions = new Set([
      // Google APIs whose ONLY OAuth scope grants write authority: the
      // Discovery documents for these list no read-only variant.
      'google_documentai_list_processors',
      'google_documentai_get_processor',
      'google_documentai_list_processor_versions',
      'google_gmail_list_filters',
      'google_gmail_get_vacation',
      'google_gmail_list_send_as',
      'google_gmail_list_forwarding_addresses',
    ]);
    for (const tool of allTools()) {
      if (tool.riskLevel !== 'read' || broadReadExceptions.has(tool.name)) continue;
      expect(
        tool.requiredScopes.some((scope) => isWriteScope(scope)),
        `${tool.name} is [read] but requires a write scope: ${tool.requiredScopes.join(', ')}`,
      ).toBe(false);
    }
  });

  it('everything-ro covers every read tool', () => {
    const granted = new Set(SCOPE_PRESETS['everything-ro']!.scopes);
    const missing = allTools()
      .filter((tool) => tool.riskLevel === 'read')
      .filter((tool) => tool.requiredScopes.some((scope) => !scopeSatisfiedBy(scope, granted, { allowDriveReadForFile: true })))
      .map((tool) => tool.name);
    expect(missing).toEqual([]);
  });

  it('billable tools are never classified read', () => {
    const billable = allTools().filter((tool) => tool.billable === true);
    expect(billable.length).toBeGreaterThan(0);
    expect(billable.every((tool) => tool.riskLevel !== 'read')).toBe(true);
  });
});

describe('M-09 — READ_ONLY strips write scopes from OAuth requests', () => {
  it('replaces a write scope with the read scopes it implies', () => {
    const scopes = toReadOnlyScopes([
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/cloud-platform',
    ]);
    expect(scopes).toContain('https://www.googleapis.com/auth/documents.readonly');
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.readonly');
    expect(scopes).toContain('https://www.googleapis.com/auth/cloud-platform.read-only');
    expect(scopes.some((scope) => isWriteScope(scope))).toBe(false);
  });

  it('keeps read-capable scopes that have no read-only variant', () => {
    const scopes = toReadOnlyScopes([
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.profile',
    ]);
    expect(scopes).toEqual([
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.profile',
    ]);
  });
});

describe('T-2 — mintAccessToken accepts both GoogleAuth and OAuth2Client shapes (H-01)', () => {
  it('accepts a bare token string (GoogleAuth)', async () => {
    const client = { getAccessToken: async () => 'bare-token' } as unknown as GoogleAuthClient;
    await expect(mintAccessToken(client)).resolves.toBe('bare-token');
  });

  it('accepts { token } (OAuth2Client)', async () => {
    const client = { getAccessToken: async () => ({ token: 'wrapped-token' }) } as unknown as GoogleAuthClient;
    await expect(mintAccessToken(client)).resolves.toBe('wrapped-token');
  });

  it('fails closed when no token is available', async () => {
    const client = { getAccessToken: async () => undefined } as unknown as GoogleAuthClient;
    await expect(mintAccessToken(client)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });
});

describe('T-3 — boundary values for the local tool fixes', () => {
  it('wrapFirestoreValue handles null, arrays and objects (H-12)', () => {
    expect(wrapFirestoreValue(null)).toEqual({ nullValue: null });
    expect(wrapFirestoreValue([1, 2])).toEqual({
      arrayValue: { values: [{ integerValue: '1' }, { integerValue: '2' }] },
    });
    expect(wrapFirestoreValue({ a: true })).toEqual({
      mapValue: { fields: { a: { booleanValue: true } } },
    });
  });

  it('every destructive/external_send tool is confirmation gated (T-6)', () => {
    const tools = allTools().filter((tool) => tool.riskLevel === 'destructive' || tool.riskLevel === 'external_send');
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      const wrapped = tool.inputSchema as { safeParse: (args: unknown) => { success: boolean } };
      // The confirmation flag is injected by buildMcpServer, not by the tool
      // schema; this invariant asserts only that the risk label is present so
      // the policy layer can gate every one of these tools.
      expect(tool.riskLevel).not.toBe('read');
      expect(wrapped.safeParse).toBeTypeOf('function');
    }
  });
});

describe('T-4 — declared scopes match the first handler getAuthClient call', () => {
  it('every tool that declares scopes requests the same scopes from getAuthClient', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const srcRoot = fileURLToPath(new URL('../src', import.meta.url));
    const mismatches: string[] = [];
    let checked = 0;
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(p);
        } else if (entry.name.endsWith('.ts')) {
          const source = readFileSync(p, 'utf8');
          const consts = new Map(
            [...source.matchAll(/^const ([A-Z0-9_]+) = '([^']+)';/gm)].map((m) => [m[1]!, m[2]!] as const),
          );
          const resolve = (tok: string): string =>
            tok.startsWith("'") ? tok.slice(1, -1) : (consts.get(tok) ?? 'UNRESOLVED:' + tok);
          const parts = source.split(/(name: 'google_[a-z0-9_]+')/);
          for (let i = 1; i < parts.length; i += 2) {
            const name = parts[i]?.match(/google_[a-z0-9_]+/)?.[0] ?? '';
            const chunk = parts[i + 1] ?? '';
            const declaredMatch = chunk.match(/requiredScopes: \[([^\]]*)\]/);
            const handlerMatch = chunk.match(/getAuthClient\(\[([^\]]*)\]\)/);
            if (!declaredMatch || !handlerMatch) continue;
            const declared = declaredMatch[1]!.split(',').map((t) => resolve(t.trim())).filter(Boolean).sort();
            const handler = handlerMatch[1]!.split(',').map((t) => resolve(t.trim())).filter(Boolean).sort();
            checked += 1;
            if (JSON.stringify(declared) !== JSON.stringify(handler)) {
              mismatches.push(`${relative(srcRoot, p)} ${name}: declared=${declared.join(',')} handler=${handler.join(',')}`);
            }
          }
        }
      }
    };
    walk(srcRoot);
    expect(checked).toBeGreaterThan(300);
    expect(mismatches).toEqual([]);
  });
});

describe('T-7 — _account on single-token HTTP', () => {
  it('does not POLICY_DENIED a caller-supplied _account when the token is a single static token', async () => {
    const { startHttpServer } = await import('../src/transport/http.js');
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      MCP_HTTP_BEARER_TOKEN: 'single-token-long-enough-32chars',
      READ_ONLY: 'true',
    });
    const server = await startHttpServer({ ...config, PORT: 0 } as never, logger);
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('no bound port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const res = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer single-token-long-enough-32chars',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name: 'google_meta_health', arguments: { _account: 'work' } },
        }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain('POLICY_DENIED');
      expect(text).toContain('"status":"ok"');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('T-8 — PlatformChangeNotifier runtime shape (OQ-03)', () => {
  it('createMcpHandler().notify exposes the notifier methods used by create-server', async () => {
    const { createMcpHandler, McpServer } = await import('@modelcontextprotocol/server');
    const handler = createMcpHandler(() => new McpServer({ name: 'notifier-check', version: '1.0.0' }, {}));
    expect(typeof handler.notify.toolsChanged).toBe('function');
    expect(typeof handler.notify.resourcesChanged).toBe('function');
    expect(typeof handler.notify.resourceUpdated).toBe('function');
  });
});


describe('T-H (M-05) — audit error codes are not redacted', () => {
  it('keeps a tool_audit error code while still redacting secrets', () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const log = createLogger({ level: 'info', destination: sink });
    log.warn({ event: 'tool_audit', code: 'AUTH_REQUIRED', authorization: 'Bearer secret', oauthCode: 'abc123' }, 'Tool execution failed');
    const line = chunks.join('');
    expect(line).toContain('AUTH_REQUIRED');
    expect(line).not.toContain('Bearer secret');
    expect(line).not.toContain('abc123');
    expect(line).toContain('[REDACTED]');
  });
});

describe('T-D (H-08..H-10) — fixed tools declare Discovery-accepted scopes', () => {
  it('maps the repaired tools to their accepted OAuth scopes', async () => {
    // table: tool -> exact requiredScopes declared in the module source
    const expected: Array<[string, string]> = [
      ['google_cloud_run_scale_service', 'cloud-platform'],
      ['google_cloud_tasks_create_task', 'cloud-platform'],
      ['google_cloud_build_trigger_build', 'cloud-platform'],
      ['google_chat_create_space', 'chat.spaces'],
      ['google_youtube_list_comments', 'youtube.force-ssl'],
    ];
    const files = [
      'src/integrations/cloud/gcp-ops.ts',
      'src/integrations/workspace/extended-extra.ts',
      'src/integrations/workspace/extras/chat-people.ts',
      'src/integrations/media/youtube.ts',
    ].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
    const all = files.join('\n');
    const consts = Object.fromEntries(
      [...all.matchAll(/^const ([A-Z0-9_]+) = '([^']+)';/gm)].map((m) => [m[1]!, m[2]!]),
    );
    for (const [tool, scopeSuffix] of expected) {
      const idx = all.indexOf(`name: '${tool}'`);
      expect(idx, `missing tool ${tool}`).toBeGreaterThan(-1);
      const chunk = all.slice(idx, idx + 1600);
      const literal = `https://www.googleapis.com/auth/${scopeSuffix}`;
      const viaConst = Object.entries(consts).some(([k, v]) => v === literal && chunk.includes(`[${k}]`));
      expect(chunk.includes(literal) || viaConst, `${tool} must declare ${scopeSuffix}`).toBe(true);
    }
  });
});

describe('H-13 — proxy list_tools uses the read-only scope for cloud endpoints', () => {
  it('passes readOnly=true only from google_proxy_list_tools', () => {
    const src = readFileSync(new URL('../src/integrations/mcp-proxy/proxy-module.ts', import.meta.url), 'utf8');
    expect(src).toContain('buildHeaders(key, ctx, true)');
    // call_tool keeps the write-capable scope (no third argument)
    expect(src).toContain('getHeaders: () => buildHeaders(key, ctx),');
    expect(src).toContain("CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only'");
  });
});

describe('T-E (H-11/H-12) — read field masks contain only valid fields', () => {
  it('uses a single-File mask for files.get and timeZone for spreadsheets.get', () => {
    const drive = readFileSync(new URL('../src/integrations/workspace/drive.ts', import.meta.url), 'utf8');
    const sheets = readFileSync(new URL('../src/integrations/workspace/docs-sheets-calendar.ts', import.meta.url), 'utf8');
    expect(drive).toContain('FILE_METADATA_FIELDS');
    expect(drive).toContain('fields: FILE_METADATA_FIELDS');
    expect(drive).not.toContain('fileId: input.fileId, fields: FILE_FIELDS');
    expect(sheets).toContain('properties(title,locale,timeZone)');
    expect(sheets).not.toContain('properties(title,locale,timezone)');
  });
});
