import { CLIENT_NAME_MAX, errorJson, type OAuthRouteResponse } from './as-common.js';

export interface DcrRegistrationFields {
  redirectUris: string[];
  grantTypes: string[];
  authMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  clientName?: string;
}

export type DcrParseResult = { error: OAuthRouteResponse } | ({ error?: undefined } & DcrRegistrationFields);

/** RFC 7591 dynamic client registration metadata validation (legacy path). */
export function parseDcrRegistration(
  body: unknown,
  isAllowedRedirect: (raw: string) => boolean,
): DcrParseResult {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { error: errorJson(400, 'invalid_client_metadata', 'The registration request body must be a JSON object.') };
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

  const grantTypesRaw = metadata.grant_types;
  const grantTypes = grantTypesRaw === undefined ? ['authorization_code', 'refresh_token'] : grantTypesRaw;
  if (
    !Array.isArray(grantTypes) ||
    grantTypes.length === 0 ||
    grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')
  ) {
    return { error: errorJson(400, 'invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported.') };
  }

  const authMethodRaw = metadata.token_endpoint_auth_method;
  const authMethod =
    authMethodRaw === undefined || authMethodRaw === 'none'
      ? 'none'
      : authMethodRaw === 'client_secret_post' || authMethodRaw === 'client_secret_basic'
        ? (authMethodRaw as 'client_secret_post' | 'client_secret_basic')
        : null;
  if (authMethod === null) {
    return { error: errorJson(400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.') };
  }

  const clientNameRaw = metadata.client_name;
  const clientName =
    clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
  if (clientName === null) {
    return { error: errorJson(400, 'invalid_client_metadata', 'client_name must be a string.') };
  }
  return { redirectUris, grantTypes, authMethod, clientName };
}
