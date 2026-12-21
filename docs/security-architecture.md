# Security Architecture

## 1. Security Posture & Threat Model

Because this server bridges AI agents to sensitive Google Workspace, Cloud, and Firebase resources, the primary threats are:
1. **Prompt injection** embedded inside retrieved emails, Docs, Drive files, Keep notes, Meet transcripts, Apps Script sources, or web/YouTube metadata.
2. **Unintended destructive actions** or **exfiltration via tool chaining** (e.g., reading private mail or Realtime Database data and sending it externally via Gmail, Chat or FCM).
3. **Over-privileged OAuth tokens** triggering unnecessary blast radius and Google restricted-scope obligations.
4. **Credential leakage** via logs, error messages, stdout corruption, or unencrypted disk storage.
5. **Runtime CVEs** (specifically mitigating CVE-2026-143945 by enforcing Node.js `>=26.15.1`).
6. **Direct-REST side channels** (Remote Config / Realtime Database) bypassing the `googleapis` client stack — guarded with strict URL construction and path validation.

## 2. Controls & Mitigations

### 2.1 Authentication & Credential Storage
- **OAuth 2.0 + PKCE:** All interactive logins use PKCE (`S256`), cryptographically random `state`, and ephemeral loopback listeners (`127.0.0.1`).
- **Encrypted Token Store:** Refresh tokens and access tokens are encrypted at rest with **AES-256-GCM** using a 256-bit key derived from `GOOGLE_MCP_MASTER_KEY` (via `scrypt` with random per-record salt and 96-bit IV). File permissions enforced at `0600` (directory `0700`).
- **Single-flight refresh:** Prevents concurrent refresh-token race conditions and accidental revocation.
- **No secrets in repo or logs:** Pino redacts `authorization`, `access_token`, `refresh_token`, `client_secret`, `cookie`, and `*.apiKey` paths automatically.

### 2.2 Least Privilege & Scope Management
- **Incremental presets:** Users authorise only needed modules (e.g., `workspace-read`, `drive-file`, `calendar`, `youtube-read`, `firebase-read`, `firebase-admin`).
- **Drive default:** Prefer non-sensitive `drive.file` scope where per-file access suffices; flag restricted scopes (`gmail.readonly`, `gmail.modify`, `drive`, `drive.readonly`) explicitly in CLI output and docs.
- **Read-only mode (`READ_ONLY=true`):** Physically omits write/destructive/external-send tools from registration and strips write scopes from OAuth requests.
- **Secrets without payloads:** Cloud KMS and Secret Manager tools expose metadata only — key material and secret payloads are never returned.
- **PII-free Firebase Auth surface:** the Identity Toolkit module exposes project configuration and tenant inventory only; user records (emails, phone numbers, provider details) are deliberately not enumerated through any tool.

### 2.3 Confirmation Gates & Unintended Chaining Protection
- **Risk classification:** Every tool declares `read`, `write`, `destructive`, or `external_send`.
- **Interactive elicitation first:** tools marked `destructive` or `external_send` attempt an MCP elicitation form (approve/decline) that presents the redacted arguments; clients without elicitation capability receive a structured `CONFIRMATION_REQUIRED` preview describing the exact target, parameters, and side effects, requiring an explicit retry with `_confirm: true`. Declining an elicitation returns a `POLICY_DENIED` error without executing.
- **FCM as external_send:** pushing notifications to devices is externally visible by definition — `google_firebase_send_message` and `google_firebase_send_multicast` are confirmation-gated; multicast is additionally capped at 50 tokens with per-token result reporting.
- **Allowlisting:** `ENABLED_MODULES` gates whole modules and `ENABLED_TOOLS` (new in v0.4.0) pins an exact per-tool allowlist enforced at both registration and execution. Discovery-generated methods remain deny-by-default unless in the approved manifest.

### 2.4 Prompt Injection Hygiene
- Retrieved external text (email bodies, Doc contents, Chat messages, Keep notes, Meet transcripts, Apps Script source, Realtime Database values, YouTube comments) is returned inside clearly typed structured fields with provenance metadata so calling models can distinguish untrusted data from instructions.
- Official Google Cloud remote MCP servers optionally support **Model Armor** prompt/response screening, which can be enabled at the GCP project level.

### 2.4b Direct-REST Guards (Remote Config & Realtime Database)
- **URL construction:** Remote Config calls target a fixed `https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig` template with the project id URL-encoded; Realtime Database URLs are built from a user-supplied `databaseUrl` plus a path that is regex-validated (`[A-Za-z0-9_-./]` only) and **rejects `.`/`..` segments** before any fetch.
- **Payload caps:** both read (4 MB) and write (4 MB) bodies are capped inline to prevent oversized untrusted payloads from flooding the context window.
- **Token scope:** direct REST calls mint short-lived OAuth bearer tokens from the same resolved credential as every other tool — no separate credential path exists.

### 2.5 HTTP Transport Hardening
- Strict `Content-Length` / body size limit (default 1 MB) before JSON parsing.
- Constant-time comparison (`crypto.timingSafeEqual`, SHA-256 digests) for HTTP Bearer tokens — both the single static token and every entry of the multi-user token map; authorization-server access/refresh tokens are compared with the same timing-safe lookup.
- **Multi-user token binding:** `MCP_HTTP_BEARER_TOKENS` binds each token to one stored Google account alias; every request is executed with that alias as the request-scoped account (enforced via `AsyncLocalStorage` so tools, resources and prompts cannot cross accounts within a request).
- **OAuth 2.1 resource metadata (RFC 9728):** `/.well-known/oauth-protected-resource` advertises the resource and supported token types; unauthorized requests return `401` with `WWW-Authenticate` so OAuth-capable MCP clients can discover and negotiate.
- **Built-in OAuth 2.1 authorization server (v0.5.0, `MCP_HTTP_OAUTH_SERVER_ENABLED`):** the HTTP transport can act as the authorization server itself — RFC 8414 metadata at `/.well-known/oauth-authorization-server`, RFC 7591/7592 dynamic client registration (public PKCE-only and confidential clients with SHA-256-hashed secrets), an authorization-code + PKCE flow relayed to Google (the client's own state never leaves the server — Google sees only an opaque pending id; authorization codes are single-use, 10-minute TTL, and replay revokes the tokens minted from them; client secrets are hashed at rest and compared in constant time), refresh grants and RFC 7009 revocation. Access tokens are in-memory, CSPRNG 32-byte base64url values with a configurable TTL; every `/mcp` request carrying one is bound to the Google account the user authorized during that flow. The relayed Google scopes come from a validated preset (`MCP_HTTP_OAUTH_GOOGLE_PRESET`, default `everything-ro`) or an explicit scope list.
- **Rate limiting:** `MCP_RATE_LIMIT_RPM` applies a fixed-window per-subject budget (token alias, OAuth client, or remote address); excess requests get `429` with `Retry-After`.
- **Response caching:** `MCP_READ_CACHE_TTL_MS` caches `[read]` tool responses in memory only; the cache is cleared wholesale after any successful mutating call so stale reads cannot be served.
- **Streaming tool results (`_stream: true`):** chunk delivery rides the existing `notifications/message` channel with structured payloads only (`tool`, `index`, `delta`, `cumulativeChars`) — never raw credentials or tokens — and the aggregated result still flows through the standard policy/audit pipeline.
- Default bind address `127.0.0.1` (explicit `HOST=0.0.0.0` required inside containers behind TLS termination).
- Explicit `Origin` validation to guard against DNS rebinding / browser-origin CSRF attacks on local HTTP ports.
- Container runs as a non-root user on `node:26.15.1-alpine`.

### 2.6 Audit Logging
Every tool execution writes a structured audit record containing `timestamp`, `requestId`, `accountId`, `toolName`, `riskLevel`, `confirmed`, `durationMs`, `status`, and normalised error code—**never** raw email bodies, document text, tokens, or secrets.
