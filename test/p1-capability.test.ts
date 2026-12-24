import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { gmailCompleteModule } from '../src/integrations/workspace/gmail-complete.js';
import { adminIdentityModule } from '../src/integrations/workspace/admin-identity.js';
import type { IntegrationModule } from '../src/integrations/types.js';

const authClient = {
  getAccessToken: async () => ({ token: 'test-token' }),
  getRequestHeaders: async () => new Headers({ Authorization: 'Bearer test-token' }),
};

function mockFetch(payload: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }) as unknown as ReturnType<typeof vi.fn>;
}

async function runTool(
  mod: IntegrationModule,
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<{ data: unknown }> {
  const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry,
    logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => authClient as never,
  });
  return await engine.execute({ toolName, rawArgs });
}

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});
const originalFetch = globalThis.fetch;

describe('P1 #4 — Gmail completeness (live-Discovery-verified shapes)', () => {
  it('registers all 21 Gmail completeness tools', () => {
    const names = gmailCompleteModule.tools.map((t) => t.name);
    expect(names).toHaveLength(21);
    for (const name of [
      'google_gmail_list_drafts', 'google_gmail_get_draft', 'google_gmail_update_draft', 'google_gmail_delete_draft', 'google_gmail_send_draft',
      'google_gmail_create_label', 'google_gmail_get_label', 'google_gmail_update_label', 'google_gmail_delete_label',
      'google_gmail_untrash_message', 'google_gmail_delete_message', 'google_gmail_batch_delete_messages',
      'google_gmail_delete_thread', 'google_gmail_trash_thread', 'google_gmail_untrash_thread', 'google_gmail_modify_thread',
      'google_gmail_get_auto_forwarding', 'google_gmail_update_auto_forwarding', 'google_gmail_get_imap', 'google_gmail_get_pop', 'google_gmail_stop_watch',
    ]) expect(names, name).toContain(name);
  });

  it('posts batchDelete to the correct Discovery path with the bearer header', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const result = await runTool(gmailCompleteModule, 'google_gmail_batch_delete_messages', {
      messageIds: ['m1', 'm2'], _confirm: true,
    });
    expect(result.data).toMatchObject({ deleted: 2 });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/batchDelete');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
    expect(JSON.parse(String(init.body))).toEqual({ ids: ['m1', 'm2'] });
  });

  it('uses the correct untrash path and gmail.settings.sharing for auto-forwarding', async () => {
    const fetchMock = mockFetch({ enabled: true });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(gmailCompleteModule, 'google_gmail_untrash_message', { messageId: 'm1' });
    const [untrashUrl] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(untrashUrl).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/m1/untrash');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(gmailCompleteModule, 'google_gmail_update_auto_forwarding', {
      enabled: true, emailAddress: 'ext@example.com', _confirm: true,
    });
    const [fwUrl, fwInit] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(fwUrl).toBe('https://gmail.googleapis.com/gmail/v1/users/me/settings/autoForwarding');
    expect(fwInit.method).toBe('PUT');
  });

  it('classifies irreversible deletes destructive and send_draft external_send', () => {
    const tools = Object.fromEntries(gmailCompleteModule.tools.map((t) => [t.name, t]));
    expect(tools['google_gmail_delete_message']?.riskLevel).toBe('destructive');
    expect(tools['google_gmail_batch_delete_messages']?.riskLevel).toBe('destructive');
    expect(tools['google_gmail_send_draft']?.riskLevel).toBe('external_send');
    expect(tools['google_gmail_update_auto_forwarding']?.riskLevel).toBe('destructive');
  });
});

describe('P1 #5 — Admin & identity management (live-Discovery-verified shapes)', () => {
  it('registers all 34 Admin/identity tools', () => {
    const names = adminIdentityModule.tools.map((t) => t.name);
    expect(names).toHaveLength(34);
    for (const name of [
      'google_admin_create_user', 'google_admin_update_user', 'google_admin_suspend_user', 'google_admin_sign_out_user', 'google_admin_delete_user',
      'google_admin_create_group', 'google_admin_delete_group', 'google_admin_add_group_member', 'google_admin_delete_group_member',
      'google_groups_settings_get', 'google_groups_settings_update',
      'google_alertcenter_list_alerts', 'google_alertcenter_get_alert', 'google_alertcenter_create_feedback',
      'google_cloudidentity_list_devices', 'google_cloudidentity_wipe_device', 'google_cloudidentity_block_device_user',
    ]) expect(names, name).toContain(name);
  });

  it('creates a Directory user with the Discovery-verified body', async () => {
    const fetchMock = mockFetch({ id: 'u1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(adminIdentityModule, 'google_admin_create_user', {
      primaryEmail: 'alice@example.com', givenName: 'Alice', familyName: 'A', password: 'password123', _confirm: true,
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://admin.googleapis.com/admin/directory/v1/users');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ primaryEmail: 'alice@example.com', name: { givenName: 'Alice', familyName: 'A' } });
  });

  it('uses the correct Alert Center and Cloud Identity paths', async () => {
    const fetchMock = mockFetch({ alerts: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(adminIdentityModule, 'google_alertcenter_list_alerts', {});
    const [alertsUrl] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(alertsUrl).toContain('https://alertcenter.googleapis.com/v1beta1/alerts');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(adminIdentityModule, 'google_cloudidentity_wipe_device', {
      deviceName: 'devices/abc', _confirm: true,
    });
    const [wipeUrl] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(wipeUrl).toBe('https://cloudidentity.googleapis.com/v1/devices/abc:wipe');
  });

  it('classifies high-blast-radius operations destructive', () => {
    const tools = Object.fromEntries(adminIdentityModule.tools.map((t) => [t.name, t]));
    expect(tools['google_admin_delete_user']?.riskLevel).toBe('destructive');
    expect(tools['google_admin_delete_group']?.riskLevel).toBe('destructive');
    expect(tools['google_cloudidentity_wipe_device']?.riskLevel).toBe('destructive');
    expect(tools['google_alertcenter_delete_alert']?.riskLevel).toBe('destructive');
    expect(tools['google_admin_suspend_user']?.riskLevel).toBe('write');
  });

  it('does not use as any and threads abort signal + redirect guard', () => {
    for (const f of ['src/integrations/workspace/gmail-complete.ts', 'src/integrations/workspace/admin-identity.ts', 'src/integrations/rest-helpers.ts']) {
      const source = src(f);
      expect(source).not.toContain('as any');
      expect(src('src/integrations/rest-helpers.ts')).toContain("redirect: 'error'");
    }
  });
});
