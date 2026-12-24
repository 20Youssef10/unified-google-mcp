import { DEFAULT_SCOPE } from './as-common.js';

/** RFC 8414 authorization-server metadata (2026-07-28 CIMD + legacy DCR). */
export function authorizationServerMetadata(
  baseUrl: string,
  serviceDocumentationUrl?: string,
): Record<string, unknown> {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    // 2026-07-28 CIMD: metadata-document client onboarding (the preferred path).
    client_metadata_endpoint: `${baseUrl}/oauth/client-metadata`,
    client_id_metadata_document_supported: true,
    // RFC 7591 dynamic registration (deprecated in 2026-07-28; kept for legacy clients).
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    scopes_supported: [DEFAULT_SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
    ...(serviceDocumentationUrl ? { service_documentation: serviceDocumentationUrl } : {}),
    authorization_response_iss_parameter_supported: true,
  };
}
