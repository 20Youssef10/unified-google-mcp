# Requirements Specification — Unified Google Ecosystem MCP Server

**Status:** Confirmed (Stage 2 complete — ready for Stage 3/4/5 & Approval Gate)  
**Last Updated:** 2026-12-20

## 1. Confirmed Requirements

### A. Project Scope
- **R-SCOPE-01 (Incremental rollout):** Start with a solid foundation and core **Google Workspace** integrations (Gmail, Drive, Docs, Sheets, Calendar), then expand incrementally through Dynamic API Discovery, Google Cloud, Maps Platform, YouTube, Developer APIs, and cross-service workflows. **As of v0.6.0 the expansion target is exceeded:** full Workspace (20 services incl. Keep, Meet, Apps Script, Groups, Admin SDK, Vault, Classroom + management + coursework/submission write layers), full Google Cloud Platform (28 modules incl. ops/data/AI suites, Document AI, Vertex batch prediction + tuning and Cloud Trace), full Firebase (10 modules + extras), Maps environment APIs, GA4 + Search Console — **363 curated tools across 67 modules** plus the full MCP protocol surface (resources, prompts, completions, logging, progress, subscriptions, elicitation, streaming tool results, MCP Tasks, deferred tool discovery).
- **R-SCOPE-02 (Unapproved APIs):** APIs discovered via Google API Discovery Service `v1` that are not approved remain **hidden from `tools/list`** and disabled for execution. They may be inspected via read-only meta tools (`google_meta_discover_apis` with manifest-driven approval flags, `google_meta_inspect_api` with cached Discovery documents) and managed through the `discovery` CLI.
- **R-SCOPE-03 (Ecosystem boundary):** Scope strictly covers the Google ecosystem; upstream MCP adapter interfaces remain clean enough to support future extensions without broadening v1 scope.
- **R-SCOPE-04 (Excluded by lifecycle):** Firebase Dynamic Links (shut down 2025-08-25) and other retired services must not be integrated; Crashlytics/Test Lab/Extensions surfaces are out of scope (covered by BigQuery tooling or gcloud).

### B. Architecture & Protocol
- **R-ARCH-01 (MCP SDK v2):** Build on the official MCP TypeScript SDK **v2** (`@modelcontextprotocol/server` `2.6.0`, `@modelcontextprotocol/client` `2.6.0`, targeting the `2026-07-28` MCP specification with per-era wire compatibility where provided by the SDK).
- **R-ARCH-02 (Zero-framework preference):** Avoid web/HTTP frameworks (no Express, Fastify, or Hono). Use Node.js built-in `node:http` with the official `@modelcontextprotocol/node` (`2.1.3`) adapter for Streamable HTTP.
- **R-ARCH-03 (Hybrid integration strategy):**
  1. Official Google-managed remote MCP servers (Workspace, Cloud, Maps, Developer Knowledge) where beneficial.
  2. Curated direct REST adapters via `googleapis` (`191.0.0`) for unified OAuth/permission enforcement, batching, and services lacking official MCP servers (e.g., YouTube Data API).
  3. Approval-gated dynamic API discovery from Google API Discovery Service `v1`.
- **R-ARCH-04 (Dual transport):** Must support both **local execution (`stdio`)** and **self-hosted remote execution (Streamable HTTP)** from a single codebase.

### C. Authentication & Identity
- **R-AUTH-01 (Account model):** Single-user with **multi-account support** in v1 (e.g., personal + work Google accounts), built on an account-keyed storage interface so multi-user support can be added later without redesign.
- **R-AUTH-02 (Credential providers):** Pluggable `CredentialProvider` supporting **OAuth 2.0** (user-delegated, local loopback / OOB-safe PKCE flow) first, and **Service Account / Application Default Credentials (ADC)** for Google Cloud and Firebase admin modules — with scope presets `firebase-read` / `firebase-admin` alongside the Workspace and GCP presets.
- **R-AUTH-03 (Domain-wide delegation):** Deferred beyond v1 unless Workspace organisation administration is later required.
- **R-AUTH-04 (Verification posture):** Self-hosted / user-owned GCP project (Internal or External-Testing mode; up to 100 test users for unverified restricted scopes).
- **R-AUTH-05 (Token storage):** Encrypted local file-backed token store for v1 (AES-256-GCM via Node.js `node:crypto`), behind a swappable `TokenStore` interface ready for SQLite/PostgreSQL/Secret Manager.

### D. Tool Behaviour & Security
- **R-TOOL-01 (Progressive exposure):** Expose curated core tools by default; extended and dynamically generated tools remain discoverable/callable only through controlled registry policies.
- **R-TOOL-02 (Read/write separation):** Read and write scopes and tool permissions are independently configurable (`readOnly` mode disables all write/mutating tools and requests read-only scopes where available).
- **R-TOOL-03 (Confirmation gates):** Destructive or externally visible actions (sending emails, deleting files/events, sharing publicly, modifying IAM) require explicit user confirmation — v0.4.0 attempts an interactive MCP elicitation form first (presenting redacted arguments) and falls back to the two-step `_confirm: true` guard when clients do not support elicitation.
- **R-TOOL-04 (Least privilege):** Default to narrowest viable OAuth scopes (e.g., `drive.file` where per-file access suffices, warning explicitly when restricted scopes are enabled).

### E. Deployment & DX
- **R-DEPLOY-01 (Hosting modes):** Run locally via `stdio` and self-hosted via Streamable HTTP (Docker container ready for any self-hosted server or Cloud Run).
- **R-DEPLOY-02 (Administration):** CLI + declarative config files (JSON/env) for v1, with structured Pino audit logs and zero database dependency. Web admin dashboard is out of scope for v1.
- **R-DEPLOY-03 (Multi-user HTTP auth, v0.4.0):** `MCP_HTTP_BEARER_TOKENS` binds per-user tokens to stored Google account aliases (request-scoped account binding); unauthorized requests receive `401` + `WWW-Authenticate` per RFC 9728 with `/.well-known/oauth-protected-resource` metadata. Per-client rate limiting (`MCP_RATE_LIMIT_RPM`) and optional read-response caching (`MCP_READ_CACHE_TTL_MS`) are configurable.
- **R-DEPLOY-05 (OAuth 2.1 authorization server, v0.5.0):** `MCP_HTTP_OAUTH_SERVER_ENABLED` turns the HTTP transport into a full authorization server — RFC 8414 metadata, RFC 7591/7592 dynamic client registration, the authorization-code + PKCE flow relayed to Google consent, refresh grants and RFC 7009 revocation; issued tokens authenticate `/mcp` and bind each request to the authorized Google account (the documented upgrade path from v0.4.0's static-token posture, now delivered).
- **R-DEPLOY-04 (Per-tool allowlist, v0.4.0):** `ENABLED_TOOLS` pins an exact tool set on top of `ENABLED_MODULES`, enforced at registration and execution.

### F. Runtime & Dependencies
- **R-TECH-01 (Node.js LTS):** Target **Node.js 26 Active LTS**, pinned to **`>=26.15.1`** (includes the 17 Dec 2026 fix for CVE-2026-143945 `JSON.parse` memory corruption / RCE; Node.js `>=24.24.0` Maintenance LTS is documented as fallback if a host environment lags behind).
- **R-TECH-02 (Latest stable dependencies):** Pin verified latest stable releases (`@modelcontextprotocol/server@2.6.0`, `@modelcontextprotocol/client@2.6.0`, `@modelcontextprotocol/node@2.1.3`, `googleapis@191.0.0`, `google-auth-library@11.4.1`, `zod@4.6.7`, `pino@10.4.0`, `vitest@5.1.2`, `typescript@7.1.2`, `@types/node@26.6.12`).
- **R-TECH-03 (Licence & package manager):** MIT licence, `npm` package manager.

## 2. Assumptions
- **A-01:** In the sandbox environment, Node.js is currently `v18.20.4`; Node `26.15.1` must be installed (or run via nvm/mise/Docker) before Stage 6 builds and test runs.
- **A-02:** Live Google API credentials will not be committed to the repository; automated tests in CI will rely on mocked HTTP/`googleapis` responses, with live smoke tests explicitly separated and opt-in.
- **A-03:** TypeScript `>=6.0` (we target `7.1.2`) requires explicit `"types": ["node"]` in `tsconfig.json`.

## 3. Out of Scope for v1
- Web-based administration dashboard UI.
- Multi-tenant SaaS billing, user registration, or public OAuth App Verification / CASA audit.
- Third-party (non-Google) MCP servers.
- Uncurated / unrestricted execution of raw Discovery API endpoints.
- Workspace Domain-Wide Delegation.

## 4. Open / Deferred Decisions (Non-Blocking)
- **D-01:** Exact local-only encrypted token store passphrase source (OS keychain adapter vs. `GOOGLE_MCP_MASTER_KEY` env var — v1 defaults to env var with optional keychain hook).
- **D-02:** Upstream official Google Workspace MCP server vs. direct `googleapis` default per individual Workspace service (finalised per service during M4 implementation).
