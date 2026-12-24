# Security Architecture

## 1. Security Posture & Threat Model

Because this server bridges AI agents to sensitive Google Workspace, Cloud, and Firebase resources, the primary threats are:
1. **Prompt injection** embedded inside retrieved emails, Docs, Drive files, Keep notes, Meet transcripts, Apps Script sources, or web/YouTube metadata.
2. **Unintended destructive actions** or **exfiltration via tool chaining** (e.g., reading private mail or Realtime Database data and sending it externally via Gmail, Chat or FCM).
3. **Over-privileged OAuth tokens** triggering unnecessary blast radius and Google restricted-scope obligations.
4. **Credential leakage** via logs, error messages, stdout corruption, or unencrypted disk storage.
5. **Runtime CVEs** (specifically mitigating CVE-2026-143945 — CI and the Docker image pin Node.js `26.15.1`; the package engine floor is `>=24.0.0`, so any Node 24 LTS / 26 runtime satisfies both).
6. **Direct-REST side channels** (Remote Config / Realtime Database / Vertex streaming / Discovery REST) bypassing the `googleapis` client stack — guarded with strict URL allowlists, origin assertions, and `redirect: 'error'`.

## 2. Controls & Mitigations

### 2.1 Authentication & Credential Storage
- **OAuth 2.0 + PKCE:** All interactive logins use PKCE (`S256`), cryptographically random `state`, and ephemeral loopback listeners (`127.0.0.1`).
- **Encrypted Token Store:** Refresh tokens and access tokens are encrypted at rest with **AES-256-GCM** using a 256-bit key derived from `GOOGLE_MCP_MASTER_KEY` (via `scrypt` with random per-record salt and 96-bit IV). File permissions enforced at `0600` (directory `0700`).
- **Single-flight refresh:** Prevents concurrent refresh-token race conditions and accidental revocation.
- **No secrets in repo or logs:** Pino redacts `authorization`, `access_token`, `refresh_token`, `id_token`, `client_secret`, `registration_access_token`, `masterKey`, `apiKey`, `cookie`, top-level `password`/`secret`, `x-api-key`, `oauthCode`/`authorizationCode`/`code_verifier`, and `software_statement` (the top-level error `code` field is deliberately retained) — plus wildcard (`*.`) variants of all of them at one level of nesting.

### 2.2 Least Privilege & Scope Management
- **Incremental presets:** Users authorise only needed modules (e.g., `workspace-read`, `drive-file`, `calendar-read`, `youtube-read`, `firebase-read`, `firebase-admin`).
- **Drive default:** Prefer non-sensitive `drive.file` scope where per-file access suffices; flag restricted scopes (`gmail.readonly`, `gmail.modify`, `drive`, `drive.readonly`) explicitly in CLI output and docs.
- **Read-only mode (`READ_ONLY=true`):** Physically omits write/destructive/external-send tools from registration and strips write scopes from the OAuth request before Google consent (replacing them with the read scopes they imply).
- **Secrets without payloads by default:** Cloud KMS and Secret Manager tools expose metadata only unless the operator opts in to `MCP_CLOUD_SECRET_WRITE` (then `google_cloud_secretmanager_access_secret`, `destructive`, returns the payload) or `MCP_CLOUD_IAM_KEY_WRITE` (then `google_cloud_iam_create_service_account_key`, `write`, returns a private key). Both are confirmation-gated.
- **PII-free Firebase Auth surface:** the Identity Toolkit module exposes project configuration and tenant inventory only; user records (emails, phone numbers, provider details) are deliberately not enumerated through any tool.

### 2.3 Confirmation Gates & Unintended Chaining Protection
- **Risk classification:** Every tool declares `read`, `write`, `destructive`, or `external_send`.
- **Interactive elicitation first:** tools marked `destructive` or `external_send` attempt an MCP elicitation form (approve/decline) that presents the redacted arguments; clients without elicitation capability receive a structured `CONFIRMATION_REQUIRED` preview describing the exact target, parameters, and side effects, requiring an explicit retry with `_confirm: true`. Declining an elicitation returns a `POLICY_DENIED` error without executing.
- **FCM as external_send:** pushing notifications to devices is externally visible by definition — `google_firebase_send_message` and `google_firebase_send_multicast` are confirmation-gated; multicast is additionally capped at 50 tokens with per-token result reporting.
- **Allowlisting:** `ENABLED_MODULES` gates whole modules and `ENABLED_TOOLS` (new in v0.4.0) pins an exact per-tool allowlist enforced at both registration and execution. Discovery-generated methods remain deny-by-default unless in the approved manifest.

### 2.4 Prompt Injection Hygiene
- Retrieved external text (email bodies, Doc contents, Chat messages, Keep notes, Meet transcripts, Apps Script source, Realtime Database values, YouTube comments) is returned inside clearly typed structured fields with provenance metadata so calling models can distinguish untrusted data from instructions.
- Official Google Cloud remote MCP servers optionally support **Model Armor** prompt/response screening, which can be enabled at the GCP project level.

### 2.4b Direct-REST Guards (Remote Config, Realtime Database, Vertex AI, Discovery)
- **URL construction:** Remote Config calls target a fixed `https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig` template with the project id URL-encoded.
- **Realtime Database SSRF guard (v0.7.0, SEC-001):** `databaseUrl` must be `https`, carry no userinfo/query/fragment, and its hostname must match `<instance>[.<region>].firebaseio.com|firebasedatabase.app`; the path is regex-validated (`[A-Za-z0-9_-./]` only) and rejects `.`/`..` segments. All RTDB REST fetches run with `redirect: 'error'`, so a live OAuth bearer token can never be bounced to another origin (including the cloud metadata service).
- **Vertex AI streaming guard (v0.7.0, SEC-002):** `region`, `project`, and `model` are validated against strict character allowlists before any auth, and the constructed URL is asserted to land on `<region>-aiplatform.googleapis.com` with `redirect: 'error'` on the fetch.
- **Discovery guard (v0.7.0, SEC-006):** `apiName`/`version` are validated (`[a-z0-9-]` / `[a-z0-9._-]`) and percent-encoded, the URL is asserted on `*.googleapis.com`, and on-disk cache filenames sanitise BOTH parts with a `path.resolve` containment check (no `../` traversal).
- **Payload caps:** both read (4 MB) and write (4 MB) bodies are capped inline to prevent oversized untrusted payloads from flooding the context window.
- **Token scope:** direct REST calls mint short-lived OAuth bearer tokens from the same resolved credential as every other tool — no separate credential path exists.

### 2.4.1 Client scope granularity

The built-in OAuth 2.1 authorization server issues `mcp:google-ecosystem` to every
registered client; it does not yet restrict individual clients to a subset of
Google scopes. All clients of one deployment therefore share the consented Google
scopes (`MCP_HTTP_OAUTH_GOOGLE_PRESET` / `MCP_HTTP_OAUTH_GOOGLE_SCOPES`). For a
single-tenant bridge this is acceptable, but operators running mutually untrusted
clients should either deploy separate instances with different presets or use
`MCP_HTTP_BEARER_TOKENS` with per-alias stored accounts.

### 2.5 HTTP Transport Hardening
- Strict `Content-Length` / body size limit (default 1 MB) before JSON parsing.
- Constant-time comparison (`crypto.timingSafeEqual`, SHA-256 digests) for HTTP Bearer tokens — both the single static token and every entry of the multi-user token map; authorization-server access/refresh/code maps are keyed by SHA-256 digests of the presented values (no raw token ever sits in a map key or on disk).
- **Multi-user token binding:** `MCP_HTTP_BEARER_TOKENS` binds each token to one stored Google account alias; every request is executed with that alias as the request-scoped account (enforced via `AsyncLocalStorage` so tools, resources, prompts and MCP task handles cannot cross accounts within or across requests).
- **OAuth 2.1 resource metadata (RFC 9728):** `/.well-known/oauth-protected-resource` advertises the resource (the `…/mcp` endpoint URL) and supported token types; unauthorized requests return `401` with `WWW-Authenticate` so OAuth-capable MCP clients can discover and negotiate.
- **Built-in OAuth 2.1 authorization server (v0.5.0, `MCP_HTTP_OAUTH_SERVER_ENABLED`; hardened in v0.7.0):** RFC 8414 metadata at `/.well-known/oauth-authorization-server`, RFC 7591/7592 dynamic client registration (public PKCE-only and confidential clients), 2026-07-28 CIMD client-metadata onboarding (HTTPS URL `client_id` documents are fetched and validated per the draft; `POST /oauth/client-metadata` remains a vendor extension for opaque ids), RFC 8707 resource-indicator validation with audience-bound tokens, and upstream Google revocation on token revocation/client deletion, an authorization-code + PKCE flow relayed to Google (the client's own state never leaves the server — Google sees only an opaque pending id; authorization codes are single-use, 10-minute TTL, and replay revokes the tokens minted from them AND purges that alias's cached reads), refresh grants and RFC 7009 revocation. Client secrets are shown exactly once in the registration response and stored only as SHA-256 hashes, compared in constant time; issued access/refresh/code values are stored in digest-keyed maps. Refresh tokens **rotate on every use** (OAuth 2.1), and replaying a rotated token revokes the entire token family for that client. State is optionally durable (`FileOAuthStateStore`, AES-256-GCM under the master key, fail-closed load, flushed on graceful shutdown). Each client's Google token-store alias is derived from its unique `client_id` — two clients sharing a `client_name` can never overwrite each other's tokens, and unsigned CIMD clients cannot be overwritten without the registration access token or a signed software statement (verified only against the operator-configured trusted publisher JWKS). Expiry sweeps and hard caps bound every in-memory map. Access tokens are CSPRNG 32-byte base64url values with a configurable TTL; every `/mcp` request carrying one is bound to the Google account the user authorized during that flow. The relayed Google scopes come from a validated preset (`MCP_HTTP_OAUTH_GOOGLE_PRESET`, default `everything-ro`) or an explicit scope list. OAuth scope checks honor Google's scope-implication semantics (`cloud-platform` ⇒ GCP read scopes, `documents` ⇒ `documents.readonly`, …) so broader consented scopes satisfy narrower read requirements without false `SCOPE_DENIED` errors. The `everything-ro` preset is now the union of every read tool's scopes (enforced by a catalogue-invariant test), and `READ_ONLY=true` strips write scopes from the Google consent request.
- **Rate limiting:** `MCP_RATE_LIMIT_RPM` applies a fixed-window per-subject budget (token alias, OAuth client, or remote address); excess requests get `429` with `Retry-After`. Since v0.7.0 the OAuth surface itself is throttled too — `/oauth/register`, `/oauth/client-metadata`, `/oauth/authorize`, `/oauth/token` and `/oauth/revoke` are rate-limited per IP before authentication resolves a subject (browser-redirect endpoints are exempt from the Origin check only).
- **Response caching:** `MCP_READ_CACHE_TTL_MS` caches `[read]` tool responses in memory only, scoped per account; a successful mutating call invalidates exactly that account's cached reads **for the mutated service** (plus its resource-update broadcasts), a revoked session purges that alias entirely, and HTTP shutdown clears the whole cache (Workspace 2027 disconnect rule).
- **Streaming tool results (`_stream: true`):** chunks are delivered on the legacy `notifications/message` channel and the non-deprecated `google/tool_chunk` vendor notification with structured payloads only (`tool`, `index`, `delta`, `cumulativeChars`) — never raw credentials or tokens — and the aggregated result still flows through the standard policy/audit pipeline.
- **Deferred tool facade (`MCP_DEFERRED_TOOLS`, v0.6.0):** when only the meta surface is exposed, `google_meta_invoke_tool` resolves the TARGET tool so the target's own risk level, OAuth scopes, confirmation gates, cache semantics, untrusted-content tagging and audit logging apply — with a self-recursion guard.
- Default bind address `127.0.0.1` (explicit `HOST=0.0.0.0` required inside containers behind TLS termination; the configured `MCP_HTTP_PUBLIC_URL` hostname is always accepted by Host-header validation, and trailing slashes are normalised).
- Explicit `Origin` validation to guard against DNS rebinding / browser-origin CSRF attacks on local HTTP ports.
- Container runs as a non-root user on `node:26.15.1-alpine`.

- **READ_ONLY scope stripping happens at consent time** (CLI `auth login` and the HTTP OAuth 2.1 authorization server). A token store created earlier with `READ_ONLY=false` is not rewritten; re-run `auth login` to obtain a consent-restricted token.
- **Generic `batchUpdate` tools are `destructive`** (§2.3): they accept arbitrary request arrays that may delete content, so `REQUIRE_CONFIRMATION=true` gates them wholesale rather than inspecting each request.
- **Official-MCP proxy**: `google_proxy_list_tools` uses `cloud-platform.read-only` for Cloud endpoints; `google_proxy_call_tool` uses the full `cloud-platform` scope and is `external_send` (confirmation-gated).

### 2.6 Audit Logging
Every tool execution writes a structured audit record containing `time` (Pino ISO timestamp), `requestId`, `accountId`, `toolName`, `riskLevel`, `confirmed`, `durationMs`, `status`, and normalised error code in `code` (retained: OAuth codes are redacted via specific `oauthCode`/`authorizationCode`/`code_verifier` paths)—**never** raw email bodies, document text, tokens, or secrets.
