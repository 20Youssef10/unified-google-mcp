# Security Architecture

## 1. Security Posture & Threat Model

Because this server bridges AI agents to sensitive Google Workspace and Cloud resources, the primary threats are:
1. **Prompt injection** embedded inside retrieved emails, Docs, Drive files, or web/YouTube metadata.
2. **Unintended destructive actions** or **exfiltration via tool chaining** (e.g., reading private mail and sending it externally).
3. **Over-privileged OAuth tokens** triggering unnecessary blast radius and Google restricted-scope obligations.
4. **Credential leakage** via logs, error messages, stdout corruption, or unencrypted disk storage.
5. **Runtime CVEs** (specifically mitigating CVE-2026-143945 by enforcing Node.js `>=26.15.1`).

## 2. Controls & Mitigations

### 2.1 Authentication & Credential Storage
- **OAuth 2.0 + PKCE:** All interactive logins use PKCE (`S256`), cryptographically random `state`, and ephemeral loopback listeners (`127.0.0.1`).
- **Encrypted Token Store:** Refresh tokens and access tokens are encrypted at rest with **AES-256-GCM** using a 256-bit key derived from `GOOGLE_MCP_MASTER_KEY` (via `scrypt` with random per-record salt and 96-bit IV). File permissions enforced at `0600` (directory `0700`).
- **Single-flight refresh:** Prevents concurrent refresh-token race conditions and accidental revocation.
- **No secrets in repo or logs:** Pino redacts `authorization`, `access_token`, `refresh_token`, `client_secret`, `cookie`, and `*.apiKey` paths automatically.

### 2.2 Least Privilege & Scope Management
- **Incremental presets:** Users authorise only needed modules (e.g., `workspace-read`, `drive-file`, `calendar`, `youtube-read`).
- **Drive default:** Prefer non-sensitive `drive.file` scope where per-file access suffices; flag restricted scopes (`gmail.readonly`, `gmail.modify`, `drive`, `drive.readonly`) explicitly in CLI output and docs.
- **Read-only mode (`READ_ONLY=true`):** Physically omits write/destructive/external-send tools from registration and strips write scopes from OAuth requests.

### 2.3 Confirmation Gates & Unintended Chaining Protection
- **Risk classification:** Every tool declares `read`, `write`, `destructive`, or `external_send`.
- **Two-layer confirmation:** Tools marked `destructive` or `external_send` require confirmation via MCP v2 `inputRequired` elicitation (echoing opaque `requestState`). Clients without elicitation receive a structured `CONFIRMATION_REQUIRED` preview describing the exact target, parameters, and side effects, requiring an explicit retry with `confirm: true`.
- **Allowlisting:** Tools and Discovery-generated methods are deny-by-default unless explicitly enabled in configuration or the approved manifest.

### 2.4 Prompt Injection Hygiene
- Retrieved external text (email bodies, Doc contents, Chat messages, YouTube comments) is returned inside clearly typed structured fields with provenance metadata so calling models can distinguish untrusted data from instructions.
- Official Google Cloud remote MCP servers optionally support **Model Armor** prompt/response screening, which can be enabled at the GCP project level.

### 2.5 HTTP Transport Hardening
- Strict `Content-Length` / body size limit (default 1 MB) before JSON parsing.
- Constant-time comparison (`crypto.timingSafeEqual`) for self-hosted HTTP Bearer auth tokens.
- Default bind address `127.0.0.1` (explicit `HOST=0.0.0.0` required inside containers behind TLS termination).
- Explicit `Origin` validation to guard against DNS rebinding / browser-origin CSRF attacks on local HTTP ports.
- Container runs as a non-root user on `node:26.15.1-alpine`.

### 2.6 Audit Logging
Every tool execution writes a structured audit record containing `timestamp`, `requestId`, `accountId`, `toolName`, `riskLevel`, `confirmed`, `durationMs`, `status`, and normalised error code—**never** raw email bodies, document text, tokens, or secrets.
