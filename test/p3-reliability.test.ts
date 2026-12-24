import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { AuditSink, CircuitBreaker, IdempotencyStore, MetricsCollector } from '../src/engine/reliability.js';
import { ToolPolicyFile } from '../src/security/tool-policy-file.js';
import { startHttpServer } from '../src/transport/http.js';
import type { ToolDefinition } from '../src/integrations/types.js';

const logger = createLogger({ level: 'silent' });

function writeTool(name: string, risk: 'read' | 'write'): { tool: ToolDefinition<any>; calls: { count: number } } {
  const calls = { count: 0 };
  const tool: ToolDefinition<any> = {
    name, service: 'test', title: name, description: name,
    inputSchema: z.object({ value: z.string().optional() }),
    requiredScopes: [], riskLevel: risk, tier: 'core',
    async handler(input) {
      calls.count += 1;
      return { value: input.value ?? 'default', executed: true };
    },
  };
  return { tool, calls };
}

function engineWith(tool: ToolDefinition<any>, extra: ConstructorParameters<typeof ExecutionEngine>[0] extends infer O ? Partial<O> : never = {}): ExecutionEngine {
  const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: false } });
  registry.registerDynamicTool(tool);
  return new ExecutionEngine({
    registry, logger, getAuthClient: async () => ({}) as never, ...extra,
  });
}

describe('P3 #18 — Reliability primitives', () => {
  it('circuit breaker opens after threshold failures and resets on success', () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 10_000 });
    expect(cb.enabled).toBe(true);
    cb.onFailure('svc'); cb.onFailure('svc');
    expect(() => cb.assertClosed('svc')).toThrow(/Circuit breaker open/);
    cb.onSuccess('svc');
    expect(() => cb.assertClosed('svc')).not.toThrow();
  });

  it('idempotency store returns stored values until TTL expiry', () => {
    const store = new IdempotencyStore(1000);
    store.set('k', { n: 1 });
    expect(store.get('k')).toEqual({ n: 1 });
    expect(store.get('missing')).toBeUndefined();
  });

  it('metrics collector renders Prometheus text', () => {
    const m = new MetricsCollector();
    m.observe('tool_a', 'ok', 12);
    m.observe('tool_a', 'error', 3);
    const text = m.render();
    expect(text).toContain('mcp_tool_calls_total{tool="tool_a",status="ok"} 1');
    expect(text).toContain('mcp_tool_calls_total{tool="tool_a",status="error"} 1');
  });

  it('audit sink appends JSONL records without throwing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-sink-'));
    const file = join(dir, 'nested', 'audit.jsonl');
    const sink = new AuditSink(file);
    sink.write({ event: 'tool_audit', status: 'ok' });
    await sink.flush();
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8').trim()).toContain('"status":"ok"');
  });

  it('per-tool policy file enforces deny/confirm/patterns and fails closed on invalid file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-file-'));
    const file = join(dir, 'policy.json');
    writeFileSync(file, JSON.stringify({
      tools: {
        dangerous: { effect: 'deny' },
        guarded: { effect: 'confirm' },
        restricted: { denyArgPatterns: ['@external\\.com'] },
      },
    }));
    const { tool } = writeTool('w1', 'write');
    const pf = new ToolPolicyFile(file);
    await expect(engineWith(tool, { policyFile: pf }).execute({ toolName: 'w1', rawArgs: {} })).resolves.toMatchObject({ ok: true });

    const denyTool = writeTool('dangerous', 'write');
    await expect(engineWith(denyTool.tool, { policyFile: pf }).execute({ toolName: 'dangerous', rawArgs: {} })).rejects.toMatchObject({ code: 'POLICY_DENIED' });
    const guardedTool = writeTool('guarded', 'write');
    await expect(engineWith(guardedTool.tool, { policyFile: pf }).execute({ toolName: 'guarded', rawArgs: {} })).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    await expect(engineWith(guardedTool.tool, { policyFile: pf }).execute({ toolName: 'guarded', rawArgs: {}, confirmed: true })).resolves.toMatchObject({ ok: true });
    const restTool = writeTool('restricted', 'write');
    await expect(engineWith(restTool.tool, { policyFile: pf }).execute({ toolName: 'restricted', rawArgs: { value: 'bob@external.com' } })).rejects.toMatchObject({ code: 'POLICY_DENIED' });

    // invalid JSON fails closed (separate file avoids mtime-cache collision)
    const badFile = join(dir, 'invalid.json');
    writeFileSync(badFile, '{not json');
    await expect(engineWith(tool, { policyFile: new ToolPolicyFile(badFile) }).execute({ toolName: 'w1', rawArgs: {} })).rejects.toMatchObject({ code: 'POLICY_DENIED' });

    // M-15: invalid regex fails closed as POLICY_DENIED (not UPSTREAM_ERROR)
    const badRegexFile = join(dir, 'bad-regex.json');
    writeFileSync(badRegexFile, JSON.stringify({ tools: { w1: { denyArgPatterns: ['('] } } }));
    await expect(engineWith(tool, { policyFile: new ToolPolicyFile(badRegexFile) }).execute({ toolName: 'w1', rawArgs: {} })).rejects.toMatchObject({ code: 'POLICY_DENIED' });
  });
});

describe('P3 #18 — Engine integration (dry-run, idempotency)', () => {
  it('dry-run mode returns a plan without executing mutating tools', async () => {
    const { tool, calls } = writeTool('mutate', 'write');
    const engine = engineWith(tool, { dryRun: true });
    const res = await engine.execute({ toolName: 'mutate', rawArgs: { value: 'x' } });
    expect(res.data).toMatchObject({ dryRun: true, wouldExecute: false, tool: 'mutate' });
    expect(calls.count).toBe(0);
  });

  it('_idempotencyKey replays the earlier result for identical arguments only', async () => {
    const { tool, calls } = writeTool('mutate', 'write');
    const engine = engineWith(tool);
    const first = await engine.execute({ toolName: 'mutate', rawArgs: { value: 'a', _idempotencyKey: 'k1' } });
    const second = await engine.execute({ toolName: 'mutate', rawArgs: { value: 'a', _idempotencyKey: 'k1' } });
    expect(calls.count).toBe(1);
    expect(first.data).toEqual(second.data);
    expect(second.replayed).toBe(true);
    // M-17: different arguments under the same key must not replay stale data.
    const third = await engine.execute({ toolName: 'mutate', rawArgs: { value: 'b', _idempotencyKey: 'k1' } });
    expect(calls.count).toBe(2);
    expect(third.data).not.toEqual(first.data);
  });
});

describe('P3 #18 — HTTP readiness and metrics endpoints', () => {
  it('serves /readyz and an authenticated /metrics when enabled', async () => {
    const token = 'p3-metrics-token-32chars-minimum';
    const config = loadConfig({
      MCP_TRANSPORT: 'http', HOST: '127.0.0.1',
      MCP_HTTP_BEARER_TOKEN: token, READ_ONLY: 'true', MCP_METRICS_ENABLED: 'true',
    });
    const server = await startHttpServer({ ...config, PORT: 0 } as never, logger);
    const address = server.address();
    if (!address || typeof address === 'string') { server.close(); throw new Error('no port'); }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      expect((await fetch(`${base}/readyz`)).status).toBe(200);
      expect((await fetch(`${base}/metrics`)).status).toBe(401);
      const res = await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('mcp_tool_calls_total');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
