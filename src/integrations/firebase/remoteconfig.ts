import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { mintAccessToken } from '../../auth/access-token.js';
import type { GoogleAuthClient, IntegrationModule } from '../types.js';

const FIREBASE = 'https://www.googleapis.com/auth/firebase';
const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';

/** Direct-REST adapter: uses the Node global fetch (tests substitute globalThis.fetch). */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const REMOTE_CONFIG_URL = 'https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig';

/**
 * Firebase Remote Config templates via the v1 REST API (googleapis does not
 * ship a firebaseremoteconfig client, so this is a curated direct adapter).
 */
export const firebaseRemoteConfigModule: IntegrationModule = {
  id: 'firebase:remoteconfig',
  category: 'firebase',
  displayName: 'Firebase Remote Config',
  mode: 'direct_rest',
  requiredScopes: [FIREBASE_READ],
  tools: [
    {
      name: 'google_firebase_remoteconfig_get_template',
      service: 'firebase_remoteconfig',
      title: 'Get Remote Config Template',
      description: 'Fetch the active Remote Config template (parameters, conditions, version) including its ETag.',
      inputSchema: z.object({
        project: z.string().min(1),
      }),
      requiredScopes: [FIREBASE_READ], // aligned with the handler's getAuthClient call
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE_READ]);
        const token = await getBearer(auth);
        const res = await fetchFn(remoteConfigUrl(input.project), {
          method: 'GET',
          headers: { authorization: token },
          // L-09: never bounce a bearer token to a redirect target.
          redirect: 'error',
          signal: ctx.abortSignal,
        });
        if (!res.ok) {
          throw remoteConfigError(res.status, await res.text());
        }
        const etag = res.headers.get('etag') ?? undefined;
        const template = (await res.json()) as Record<string, unknown>;
        return { etag, parameters: template.parameters ?? {}, parameterGroups: template.parameterGroups ?? {}, conditions: template.conditions ?? [], version: template.version ?? undefined };
      },
    },
    {
      name: 'google_firebase_remoteconfig_update_template',
      service: 'firebase_remoteconfig',
      title: 'Publish Remote Config Template',
      description:
        'Publish a Remote Config template (parameters/conditions). Optional etag enforces optimistic concurrency. Write operation.',
      inputSchema: z.object({
        project: z.string().min(1),
        parameters: z.record(z.string(), z.unknown()).describe('Remote Config parameter map'),
        conditions: z.array(z.unknown()).optional(),
        etag: z.string().optional().describe('ETag from a previous get for conditional updates'),
      }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const token = await getBearer(auth);
        const headers: Record<string, string> = { authorization: token, 'content-type': 'application/json' };
        if (input.etag) {
          headers['if-match'] = input.etag;
        }
        const body = JSON.stringify({
          parameters: input.parameters,
          conditions: input.conditions ?? [],
        });
        const res = await fetchFn(remoteConfigUrl(input.project), {
          method: 'PUT',
          headers,
          body,
          redirect: 'error',
          signal: ctx.abortSignal,
        });
        if (!res.ok) {
          throw remoteConfigError(res.status, await res.text());
        }
        const updated = (await res.json()) as Record<string, unknown>;
        return { published: true, etag: res.headers.get('etag') ?? undefined, version: updated.version ?? undefined };
      },
    },
  ],
};

function remoteConfigUrl(project: string): string {
  return REMOTE_CONFIG_URL.replace('{project}', encodeURIComponent(project));
}

async function getBearer(authClient: unknown): Promise<string> {
  // H-01: accept both GoogleAuth (bare string) and OAuth2Client ({ token }).
  const token = await mintAccessToken(
    authClient as GoogleAuthClient,
    'No access token available for the Remote Config call.',
  );
  return `Bearer ${token}`;
}

function remoteConfigError(status: number, text: string): McpPlatformError {
  const code = status === 401 || status === 403 ? 'SCOPE_DENIED' : status === 412 ? 'INVALID_ARGUMENT' : 'UPSTREAM_ERROR';
  return new McpPlatformError(code, `Remote Config call failed (${status}): ${text.slice(0, 300)}`);
}
