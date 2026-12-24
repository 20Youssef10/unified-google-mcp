import { CLIENT_NAME_MAX, errorJson, type OAuthRouteResponse } from './as-common.js';

export type ClientUpdateParseResult =
  | { error: OAuthRouteResponse }
  | { error?: undefined; redirectUris: string[]; clientName?: string };

/** RFC 7592 client metadata update validation. */
export function parseClientUpdate(
  body: unknown,
  currentName: string | undefined,
  isAllowedRedirect: (raw: string) => boolean,
): ClientUpdateParseResult {
  if (body === null || typeof body !== 'object') {
    return { error: errorJson(400, 'invalid_client_metadata', 'The update body must be a JSON object.') };
  }
  const metadata = body as Record<string, unknown>;
  const redirectUrisRaw = metadata.redirect_uris;
  if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
    return { error: errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).') };
  }
  const redirectUris: string[] = [];
  for (const raw of redirectUrisRaw) {
    if (typeof raw !== 'string' || !isAllowedRedirect(raw)) {
      return { error: errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (and match any configured host allowlist).') };
    }
    redirectUris.push(raw);
  }
  const clientNameRaw = metadata.client_name;
  const clientName = clientNameRaw === undefined ? currentName : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
  if (clientName === null) {
    return { error: errorJson(400, 'invalid_client_metadata', 'client_name must be a string.') };
  }
  return { redirectUris, clientName };
}
