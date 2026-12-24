# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.9.x` | ✅ Current |
| `0.8.x` | ❌ Superseded |
| `< 0.8` | ❌ Unsupported |

## Reporting a Vulnerability

**Please do not open a public issue for security vulnerabilities.**

Use [GitHub Private Vulnerability Reporting][advisories] (Security → Advisories →
"Report a vulnerability") to report a vulnerability privately. Include:

- Affected version and configuration (transport, `READ_ONLY`, enabled modules)
- Reproduction steps or a minimal proof of concept
- Expected vs. actual behaviour and impact (e.g. token exposure, authorisation bypass, SSRF)
- Any suggested remediation

We will acknowledge reports within **72 hours** and aim to provide a remediation
timeline within **7 days**. Credit is given to reporters who wish to be named.

## Security Architecture & Hardening

This server handles Google OAuth tokens, encrypted token persistence and
high-authorisation tool calls. Key controls documented in
[`docs/security-architecture.md`](docs/security-architecture.md):

- **Encrypted token store:** AES-256-GCM with AAD, scrypt key derivation, atomic
  `0600` writes, bounded derived-key cache.
- **OAuth 2.1 authorization server:** PKCE S256, CIMD, single-use codes, refresh

> **Warning:** with `MCP_HTTP_OAUTH_SERVER_ENABLED=true`, client registration is
> open and accepts arbitrary HTTPS redirect URIs unless you configure
> `MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true` and/or
> `MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS`. Do not expose the authorization
> server to untrusted networks without one of those controls or an allowlisting
> reverse proxy.
  token rotation with family revocation, state persistence.
- **Least privilege:** `READ_ONLY=true` strips write scopes from OAuth consent at
  login/authorization time; `everything-ro` covers all `[read]` tools. High-blast-radius
  families (Secret Manager write/access, IAM key creation, Crashlytics alpha) are
  opt-in via `MCP_CLOUD_SECRET_WRITE`, `MCP_CLOUD_IAM_KEY_WRITE` and
  `MCP_FIREBASE_CRASHLYTICS_ALPHA`.
- **Per-tool policy file:** `MCP_POLICY_FILE` supports `deny`, `confirm`,
  `maxArgumentBytes` and `denyArgPatterns`; invalid files fail closed.
- **Transport guards:** Host/Origin validation, bearer token checks, constant-time
  comparison, `MCP_MAX_BODY_BYTES` body limit, redirect-refused REST calls
  (bearer tokens never follow redirects), SSRF host allowlists.
- **Confirmation gating:** `destructive` and `external_send` tools require
  `_confirm: true` or interactive elicitation.
- **Audit & redaction:** structured Pino audit records (with error codes retained),
  optional JSONL sink (`MCP_AUDIT_SINK_PATH`), recursive redaction of secrets,
  and optional Prometheus/OTLP metrics.

## Safe Deployment Checklist

1. Keep `READ_ONLY=true` unless write tools are required; enable only needed modules.
2. Set a strong `GOOGLE_MCP_MASTER_KEY` (≥16 characters) and protect `.data/tokens.enc.json`.
3. Bind to `127.0.0.1` unless behind TLS termination and a trusted reverse proxy.
4. Configure `MCP_HTTP_BEARER_TOKEN` / `MCP_HTTP_BEARER_TOKENS` (or OAuth 2.1) for HTTP.
5. Enable `MCP_POLICY_FILE` to enforce organisation-specific tool restrictions.
6. Keep dependencies patched; CI runs `npm audit --omit=dev --audit-level=high`.

[advisories]: https://github.com/20Youssef10/unified-google-mcp/security/advisories
