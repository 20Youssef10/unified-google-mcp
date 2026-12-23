import type { GoogleAuthClient } from '../integrations/types.js';
import { McpPlatformError } from '../engine/errors.js';

/**
 * Normalise OAuth request headers to a plain record before merging them into
 * a `RequestInit.headers` object (C-01).
 *
 * `AuthClient.getRequestHeaders()` returns the Node global `Headers` class,
 * whose entries live in an internal slot rather than as own enumerable
 * properties. `{ ...headers }` and `Object.assign(target, headers)` therefore
 * produce `{}` and silently drop `Authorization`. Materialise the entries via
 * `Headers.entries()` first; plain records still pass through unchanged.
 */
export function headersToRecord(headers: Headers | Record<string, string>): Record<string, string> {
  return headers instanceof Headers ? Object.fromEntries(headers.entries()) : { ...headers };
}

/**
 * Minimal shape needed to mint an access token. `GoogleAuth.getAccessToken()`
 * resolves to the bare token string; `OAuth2Client.getAccessToken()` resolves
 * to `{ token, res }`. Both shapes are accepted (H-01) — the earlier
 * hand-rolled adapters destructured `{ token }` unconditionally, which made
 * every ADC / service-account deployment fail with AUTH_REQUIRED.
 */
export interface AccessTokenSource {
  getAccessToken?: () => Promise<string | { token?: string | null } | null | undefined>;
}

/**
 * Mint an access token from an OAuth2Client or a GoogleAuth (ADC) client.
 * Throws McpPlatformError('AUTH_REQUIRED') when no token can be obtained.
 */
export async function mintAccessToken(
  client: GoogleAuthClient | AccessTokenSource,
  message = 'No access token available for the Google API call.',
): Promise<string> {
  const source = client as AccessTokenSource;
  if (typeof source?.getAccessToken !== 'function') {
    throw new McpPlatformError(
      'AUTH_REQUIRED',
      'The resolved auth client cannot mint an access token for a direct REST call.',
    );
  }
  const obtained = await source.getAccessToken();
  const token = typeof obtained === 'string' ? obtained : obtained?.token;
  if (!token) {
    throw new McpPlatformError('AUTH_REQUIRED', message);
  }
  return token;
}
