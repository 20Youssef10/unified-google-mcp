import { createHash } from 'node:crypto';
import { base64url, constantTimeEquals, errorJson, type OAuthRouteResponse } from './as-common.js';

/** RFC 7636 PKCE S256 verifier check (43-128 chars per OAuth 2.1). */
export function verifyPkceS256(verifier: string | undefined, challenge: string): boolean {
  if (!verifier || verifier.length < 43 || verifier.length > 128) return false;
  const derived = base64url(createHash('sha256').update(verifier, 'ascii').digest());
  return constantTimeEquals(derived, challenge);
}

/** RFC 8707 resource-indicator validation; returns an error response on mismatch. */
export function validateResourceIndicator(
  presented: string | undefined,
  expected: string | undefined,
  recordResource?: string,
): OAuthRouteResponse | undefined {
  if (!expected) return undefined;
  if (!presented) {
    return errorJson(400, 'invalid_target', 'The resource parameter is required (RFC 8707).');
  }
  if (presented !== expected || (recordResource && presented !== recordResource)) {
    return errorJson(400, 'invalid_target', 'The resource parameter does not match the canonical MCP resource URI.');
  }
  return undefined;
}
