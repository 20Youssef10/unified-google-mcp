# Changelog

All notable changes to this project are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.1.0] — 2026-12-29

Deferred roadmap delivery, agent/client onboarding, and documentation polish.

### Deferred roadmap items delivered
- **Monolithic module split:** `src/integrations/platforms/google-platforms.ts` is now a small aggregator over per-family modules (`google-photos.ts`, `google-maps-platforms.ts`, `google-cloud-platforms.ts`, `google-ads.ts`, `google-admanager.ts`, shared `platform-helpers.ts`). `src/server/create-server.ts` module registration moved to `src/server/module-manifest.ts` (`registerDefaultModules`). Tool/module counts are unchanged.
- **Regional Google remote MCP endpoints:** `google_proxy_list_servers` now returns `regionalServers` alongside the 95 global endpoints, and `google_proxy_list_tools` / `google_proxy_call_tool` accept an optional `region` for allowlisted regional services (Cloud SQL, AlloyDB, Apigee API hub, Audit Manager, Agent Registry, CX Agent Studio `us`/`eu`, Dataflow, Composer, Chronicle, Secure Source Manager, Vertex AI/Agent Platform toolsets). Region validation is per-service and rejects unsupported locations. **Model Armor is intentionally not included** because `modelarmor.<location>.rep.googleapis.com` is its REST/gRPC API, not an MCP server.
- **Distributed state & rate limiting:** added encrypted `RedisOAuthStateStore`, `UpstashOAuthStateStore` (REST, no driver dependency), and `FirestoreOAuthStateStore` (REST + ADC token); `MCP_HTTP_OAUTH_STATE_BACKEND=file|upstash|firestore` wires them into the HTTP OAuth server. Added `DistributedRateLimiter` + `UpstashRateLimitStore` (atomic Redis Lua sliding window) with `MCP_RATE_LIMIT_BACKEND=memory|upstash`; the HTTP transport awaits decisions and fails closed (503) if the backend is unavailable. Documented that OAuth AS live state remains in-process, so active-active replicas also need sticky sessions or external coordination.
- **Transitive `node-domexception` deprecation:** verified every published version of `node-domexception` (and `domexception`) is deprecated and the latest `google-auth-library`/`gaxios`/`node-fetch`/`fetch-blob` chain still depends on it; no safe upstream override exists yet (tracked as upstream-owned rather than adding a fragile vendored shim).

### Agent & client onboarding
- **New CLI commands:** `clients` (list supported clients/paths/transports, `--json`), `setup --client <id>` (generate or write/merge client configs with `--scope`, `--transport stdio|http`, `--write`, `--force`, `--print`, `--local`, `--no-secrets`, `--env-file`, `--config`, `--url`, `--token`), and `doctor` (Node/config/credentials/token-store/preset/backend/client/HTTP checks, `--json`, never prints secrets).
- **Supported client generators:** Claude Desktop, Claude Code, Cursor, VS Code, Copilot CLI, Windsurf, Cline, Codex (TOML), Gemini CLI, Qwen Code, OpenCode (V2 `mcp.servers`), Zed, Continue (standalone YAML), Junie, Kiro, Roo, Kilo Code, Goose, Crush, Warp, Factory Droid, Amazon Q, Amp, Trae, JetBrains AI Assistant snippet, and a generic MCP snippet.
- **MCP improvements:** serve flags (`--transport`, `--host`, `--port`, `--log-level`, `--deferred-tools`, `--read-only`, `--allow-writes`), versioned `google_meta_health`, server `title`/`websiteUrl`, updated agent instructions, and a static MCP resource `google://guide/coding-agents`.
- **Docs & examples:** new `docs/quickstart.md`, `docs/clients.md`, `docs/troubleshooting.md`, `llms.txt`, `AGENTS.md`, `skills/unified-google-mcp/SKILL.md`, and 23 copy-ready files in `examples/`. README, setup/deployment/security docs updated (including stale counts and distributed backend guidance).

## [1.0.4] — 2026-12-28

Security, correctness, and hardening remediation for the v1.0.3 codebase audit.

### Security
- **CIMD SSRF / memory DoS (HIGH-1):** CIMD `client_id` URLs now reject localhost and private/loopback/link-local/CGNAT/multicast/reserved IPv4/IPv6 literals (including IPv4-mapped IPv6), validate every DNS answer for public addresses, and pin the default HTTPS transport to the validated address via a custom DNS `lookup` (no DNS-rebinding TOCTOU, redirects refused). Document bodies are streamed with a strict 64 kB byte cap (rejecting overflow before full buffering) and the CIMD cache is capped at 1,000 entries with expired-entry sweeping.
- **Authorize-time `software_statement` claims (HIGH-2):** signed software statements are always verified when present (even when optional) and their `redirect_uris`, `client_name`, `grant_types`, and `client_id` agreement are enforced identically at `GET /oauth/authorize` CIMD onboarding and `POST /oauth/client-metadata`.
- **JWS verification (MEDIUM-3):** ES256 requires `crv: "P-256"`, JWKS candidates are filtered by `kid` when the JWS header carries one, and verification short-circuits on the first valid key.
- **API key placement (MEDIUM-1):** Aerial View, Map Tiles, and Isochrones now send `GOOGLE_API_KEY` in the `X-Goog-Api-Key` header. **Breaking behaviour change:** `google_maps_optimize_tours` now authenticates with OAuth scope `https://www.googleapis.com/auth/cloud-platform` because the Route Optimization API rejects API keys upstream (`401 UNAUTHENTICATED`). Static Maps and Street View Static retain the `key` query parameter because those legacy endpoints ignore `X-Goog-Api-Key` (verified upstream). **Migration:** re-authorise with a preset containing `cloud-platform` before calling `google_maps_optimize_tours`.
- **Log redaction (MEDIUM-2):** corrected Pino `REDACT_PATHS` bracket-quoting for `x-api-key` / `x-goog-api-key` and added wildcard paths for registration access tokens.
- **File store locking & durability (LOW-2):** cross-process advisory lockfile (`O_EXCL` with PID/mtime stale recovery and ownership tokens) now wraps `EncryptedFileTokenStore` read-modify-write transactions and `FileOAuthStateStore` saves; `atomicWritePrivateFile` best-effort fsyncs the parent directory after rename.
- **Envelope KDF upgrade (LOW-3):** new writes use envelope `v: 2` with scrypt `N=32768` (explicit `maxmem`); `v: 1` (`N=16384`) remains decryptable. Derived-key LRU includes `N` and zeroes evicted buffers.
- **Path & preview hardening (LOW-4 / INFO-1 / INFO-2):** `resourcePath()` rejects backslashes and leading slashes; confirmation previews redact additional credential-like keys; Discovery/REST/SSE error bodies use byte-accurate capped reads (10 MiB cap for Discovery/REST JSON, rejecting oversized responses instead of silently truncating).
- **Token alias strength (LOW-1):** `aliasForClient()` now uses 128 bits (32 hex chars). Legacy 12-hex aliases are still cleaned up on client deletion when a stored token bundle exists under the old alias. **Migration:** existing stored Google tokens remain usable via persisted token records; re-authorisation creates a new 32-hex alias.

### Bug fixes
- **URL CIMD client IDs (BUG-1):** `POST /oauth/client-metadata` with an `https://...` `client_id` now succeeds instead of failing the opaque-slug regex.
- **Circuit breaker (BUG-2):** circuit-open rejections no longer count as new failures or extend the cooldown.
- **Policy hot-reload (BUG-3):** `ToolPolicyFile` watches the parent directory and reloads on atomic rename/ConfigMap symlink swaps.
- **Graceful shutdown (BUG-4):** shared cleanup flushes `AuditSink`, closes the policy watcher, and clears caches/tasks on HTTP and STDIO shutdown (including programmatic `server.close()`).
- **Rotated refresh-token replay persistence (BUG-5):** unexpired rotation-replay markers are persisted in OAuth state snapshots and restored across restarts.
- **SSE parser (BUG-6):** flushes decoder state and trailing frames at EOF, releases reader locks on all paths, cancels the stream on error, and caps unterminated frame buffering.
- **Other fixes:** removed duplicate policy preflight on non-cacheable calls (BUG-7); OTLP export now includes duration metrics, `startTimeUnixNano`, and precision-safe nanosecond timestamps (BUG-8); idempotency eviction purges expired entries before active ones and preserves overwritten keys (BUG-9); corrupt token-store payloads fail closed (BUG-10); Docker `HEALTHCHECK` honours runtime `PORT` (BUG-11); Discovery URL resolution preserves base path prefixes (BUG-12); non-ASCII mail subjects use RFC 2047 UTF-8 base64 encoding (BUG-13).
- **Operational hardening:** `AuditSink` buffer is bounded with drop accounting and coalesced drain; `tasks/cancel` fails fast with `POLICY_DENIED` under `READ_ONLY=true`; CI now builds the container image and verifies `/healthz` + `HEALTHCHECK` on a non-default `PORT`; OAuth preset default difference is documented in CLI help.

## [1.0.3] — 2026-12-26

- **Release automation:** `release.yml` OIDC publish step now supports both direct `npm publish` and stage-only trusted publishers (`npm stage publish` fallback when direct publish is denied, plus a `stage_only` manual dispatch input), enabling npm trusted-publisher validation before the deadline.

## [1.0.2] — 2026-12-26

- **CI fix:** preserved MED-005 corrupt-manifest error semantics and explicit-path ENOENT fresh-manifest behaviour in `discovery manifest add` while keeping the bundled-manifest fallback for `list`/`validate`; made packaging test version-agnostic.

## [1.0.1] — 2026-12-26

- **CLI fix:** `discovery manifest list` and `discovery manifest validate` now use `loadApprovedManifest` (with bundled-manifest fallback), so `npx unified-google-mcp discovery manifest validate` works outside a repository checkout. `scripts/verify-package.mjs` now asserts this from the installed tarball in a foreign cwd.

## [1.0.0] — 2026-12-25

First stable release, prepared for npm publishing (`unified-google-mcp` package; unclaimed on npmjs) and deep Google API coverage.

- **npm packaging & CLI:**
  - Bin entrypoints `unified-google-mcp` and `google-ecosystem-mcp` both map to `dist/index.js` (`#!/usr/bin/env node` shebang); added `--version` / `-v`, `--help` / `-h` / `help` handling that runs before config loading.
  - `prepack` build script, `publishConfig` (`access: public`, `provenance: true`), `files` allowlist covering `dist`, `config`, `examples`, `scripts/start-http.mjs` and `docs` (excluding `docs/review`).
  - **Bundled manifest fallback:** when installed via `npx` or globally, `loadApprovedManifest` falls back to the manifest shipped inside the package (`bundledManifestPath()`) when `./config/discovery-approved.json` does not exist in cwd.
- **Release pipeline (`.github/workflows/release.yml` + `scripts/verify-package.mjs`):**
  - `verify-package.mjs` packs a real tarball, checks contents/shebang/bins, installs it into a temporary npm prefix, runs both installed bins (`--version`, `--help`), and verifies bundled manifest loading from a foreign cwd. Runs on every CI push and in the release workflow.
  - Tag push `vX.Y.Z` (matching `package.json`) runs full verification, creates a GitHub Release with CHANGELOG notes and the verified tarball, and publishes to npm with provenance when `NPM_TOKEN` is configured (clearly skipped with instructions otherwise). See `docs/npm-publishing.md`.
- **Tier 1 / Tier 2 Discovery deepening + reproducible generator:**
  - Added `scripts/expand-discovery-manifest.mjs` and `scripts/tier1-discovery-apis.json` (`npm run discovery:expand` dry-run; `--apply` writes). Idempotent deterministic selection and collision-safe tool naming.
  - Expanded `config/discovery-approved.json` from 574 to **1472** entries (843 read, 513 write, 116 destructive confirmation-gated) across 255 APIs. Canonicalised every `pathTemplate` against live `servicePath` prefixes and normalised `methodId` — live drift check reports **0 contract drifts and 0 unreachable Discovery documents** across all 1472 entries.
- **Remaining non-Discovery gaps implemented (curated in `platforms:google`):**
  - **Google Photos Library API** (post-March 2025 scope model): upload raw bytes to `/v1/uploads`, `mediaItems:batchCreate` (1–50 items), create album, list app-created albums, get media item — using `photoslibrary.appendonly` and `photoslibrary.readonly.appcreateddata` (app-created content only).
  - **Google Ad Manager REST v1** (GA 2026-12-08; SOAP deprecated): curated `list_networks`, `list_orders`, `list_line_items`, `run_report` (read-only `admanager.readonly` scope) plus 50 Ad Manager Discovery entries.
- **Scope presets & manifest drift automation:**
  - Added `discovery-read`, `admanager`, `photos-library` presets; extended `everything-ro` with `photoslibrary.readonly.appcreateddata` and `admanager.readonly`; marked `photoslibrary.readonly.appcreateddata` read-capable in `isWriteScope`.
  - Added `scripts/check-discovery-drift.mjs` and weekly `.github/workflows/manifest-drift.yml` (schedule + manual dispatch, opens/updates or closes a tracking GitHub issue).
- **Verification:** live gcloud E2E against GCP project `gog-workspace-mcp` (9/9 checks) plus full GitHub Actions CI, CodeQL and Secret scan.

## [0.11.0] — 2026-12-25

Closed the Google API & service coverage gap audit (`docs/review/Missing Google Apis And Services.md`, gitignored); see `docs/gap-closure.md` for the public summary.

- **Official remote MCP proxy:** expanded `OFFICIAL_GOOGLE_MCP_ENDPOINTS` from 29 to **95** globally resolvable `https://*.googleapis.com` endpoints (82 proxyable), covering all 24 endpoints named in the audit, the 10 Vertex AI toolsets, and the Google MCP servers (Android Management, Design, Health Developer, Google Home, Pay & Wallet Developer, Stitch). Proxy scope escalation remains blocked.
- **Approval-gated Discovery manifest:** expanded from 80 to **574** entries (510 read-only, 64 write) spanning **254** APIs, generated from live Discovery documents. Hardened `buildSafeDiscoveryUrl` for `{+name}`/`{+parent}` resource paths with per-segment encoding and traversal/query/fragment rejection; added 10 reviewed read-only POST compute methods to `READ_ONLY_NON_GET_METHODS`. All read entries satisfy the T-1 scope invariants (`everything-ro` coverage, no write scopes).
- **Non-Discovery Google platforms (`platforms:google`):** 17 curated tools for Google Photos Picker, Route Optimization, Aerial View, Map Tiles, Static/Street View Static, Isochrones, Model Armor, Cloud Quotas and Google Ads v26 (GAQL). Billable POST compute calls are `write` + `billable: true` so `READ_ONLY` never incurs spend.
- **Scope & docs:** added `photospicker.mediaitems.readonly` to `everything-ro`; updated derived counts (652 curated tools across 81 modules, 781 READ_ONLY, 1235 with opt-ins), `.env.example`, integration catalogue, requirements and drift guard; added `test/gap-closure.test.ts`.

## [0.10.0] — 2026-12-24

Security, protocol and reliability remediation of the 2026-12-24 audit (`docs/review/01/`, gitignored):
all P0, P1 and P2 findings implemented, plus the low-risk Phase 3 backlog items.

### Security (High)
- **S-01** Gmail draft MIME injection: single shared `buildRawMime` (`src/integrations/workspace/mail-mime.ts`) strips CR/LF/control characters from every header; `gmail-complete` no longer has a second vulnerable builder.
- **S-02** `google_drive_create_permission` / `update_permission` are `external_send` and confirmation-gated like `google_drive_share_file`.
- **S-03** 24 high-blast-radius write tools (log sinks, code deployment, scheduler/tasks SSRF, IAM keys, account takeover, Firestore batch write, Apps Script source, Classroom, Chat/Groups) now carry `confirm: true` and require `_confirm`/elicitation.
- **S-04/S-05** CIMD per spec: HTTPS URL `client_id` documents are fetched (5 s timeout, 64 kB cap, cached) and validated (`client_id` equality, required fields, redirect URIs); `POST /oauth/client-metadata` remains a documented vendor extension for opaque ids. Added `MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS` and `MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS`.
- **S-06** RFC 8707 resource indicators required on `authorize`/`token`, stored on codes/tokens, and validated on `authenticate`; 401 challenges now include `scope`.
- **S-07/L-04** `google_meta_invoke_tool` annotations are statically conservative (`readOnlyHint:false`, `destructiveHint:true`, `idempotentHint:false`, `openWorldHint:true`); network meta tools are open-world.
- **S-08** `untrustedContent` now follows payload origin (`tool.service !== 'meta'`) rather than risk level.
- **S-09** Policy pre-flight runs before the response cache; hot-reloaded deny rules cannot be bypassed by cached reads.
- **S-10** Per-account generation counter stops an in-flight refresh from resurrecting a deleted token.
- **S-11** Token revocation and client deletion call Google's revocation endpoint (`revokeUpstream`).
- **S-12** Discovery manifest schema rejects `riskLevel: read` with non-GET methods (except reviewed `logging.entries.list`); the CLI derives risk from the method and requires explicit `--risk` for non-GET.
- **M-01** Error objects replaced by thrown `McpPlatformError` in meta/tasks/proxy/vision/script handlers. **M-02** Task cancel only marks cancelled when upstream succeeds. **M-03** Resource contents carry `_meta.untrustedContent`. **M-04** Prompt arguments reject CR/LF, are capped at 200 chars and rendered as quoted data. **M-10..M-14** OAuth housekeeping (decryption errors surface as `AUTH_REQUIRED`, missing scope fails closed, rotated map cleared on delete, refresh revocation deletes access tokens, unknown state snapshot versions fail closed). **M-18** HTTP rate limiting defaults to 120 rpm and `0` is rejected with the OAuth AS enabled.

### Protocol, reliability and performance
- **C-16/M-05** `ResourceSubscriptionTracker` hoisted into `SharedPlatform` so subscriptions survive per-request HTTP servers.
- **C-21/P2-2** MCP Tasks extension (`io.modelcontextprotocol/tasks`: `tasks/list`, `tasks/get`, `tasks/cancel`, `tasks/result`) implemented and advertised in `server.capabilities.tasks`, mapping onto the account-isolated `McpTaskManager`.
- **C-04/C-05/C-08** Scope challenge, resource/audience validation, spec-compliant CIMD.
- **M-07** `/.well-known/oauth-protected-resource/mcp` and `.json` variants served.
- **M-06/P2-1** Wrapped input schemas and annotations are cached per tool definition across per-request server builds.
- **M-08** `.env.example` `ENABLED_MODULES` regenerated from `DEFAULT_ENABLED_MODULES` (79 modules) with a parity test.
- **M-09/P1-7** Presets extended (`compute/run/container/cloud-billing/contacts.other` read scopes; workspace-read/rw additions); the coverage invariant now includes dynamic Discovery tools.
- **M-15** Policy file uses `fs.watch`, compiles `denyArgPatterns` once, maps regex errors to `POLICY_DENIED`, and documents ReDoS risk.
- **M-16** `google_task_*` polling excluded from the response cache.
- **M-17** Idempotency keys hash canonical arguments and replay with `replayed: true`.
- **P2-8** Audit sink batches async writes with `0600`; OTLP push has a 10 s timeout.
- **P2-9** Sliding-window rate limiter; no active-subject eviction.
- **P2-10** OAuth AS rejects new registrations at capacity instead of evicting live clients.
- **P2-11** `redirect: 'error'` on all outbound fetches; capped error/RTDB reads; TOCTOU size guards on Drive/GCS downloads.
- **L-16** `drive.readonly ⇒ drive.file` applies only to read tools; single token-store read per auth resolution; task polling forwards the abort signal; backoff cap honours `maxBackoffMs`.
- **Packaging/CI:** `"files"` allowlist; Docker base pinned by digest; GitHub Actions pinned to commit SHAs; concurrency, timeouts, CodeQL and gitleaks workflows; Vitest stubs the GCE metadata endpoint.
- **P2-1** Sorted tool list, wrapped schemas and annotations hoisted into a revision-keyed `ToolRegistry` blueprint; `buildMcpServer` steady-state average **2.9 ms** for 706 tools (audit baseline 24.5 ms, target < 5 ms). `npm run bench:build` records the measurement in CI.
- **P2-12** Added `@vitest/coverage-v8` with enforced thresholds (30% lines/functions/statements, 20% branches; observed 53.4% lines / 46.9% branches / 48% functions), derived tool counts from the built registry (`scripts/derive-counts.mjs`), and a CI docs drift guard (`scripts/check-docs.mjs`) so adding a tool no longer requires editing literals across four files.
- **Phase 3 refactors:** split `authorization-server.ts` into `as-common.ts`, `as-metadata.ts`, `as-cimd.ts`, `as-dcr.ts`, `as-manage.ts` and `as-token.ts`; split `workspace:extras` into four service slices under `src/integrations/workspace/extras/`; cache typed `googleapis` clients per `(api, version, account, access token)` with a bounded LRU (`src/integrations/google-clients.ts`).
- **Docs:** counts and claims corrected (80 modules, 80 Discovery entries, task-handle tools, `ui://` vendor extension, secrets opt-ins, Pino redaction, spec-compliant CIMD).

## [0.9.0] — 2026-12-24

Major release: full remediation of the 49 post-v0.8.0 audit findings and implementation of all 18
items in the capability-gap backlog (P0–P3). Curated tools grew from **363 → 635 across 81 modules**,
approved Discovery entries from **26 → 80**, and the READ_ONLY surface from **242 → 332**
(**715** tools registered with write-enabled). All changes below are included in this release.

### Remediation & verification

Full remediation of the 44 findings in the code audit (`docs/review/`, gitignored). Tool surface is
unchanged (363 curated / 67 modules / 389 with Discovery); the READ_ONLY posture now exposes 239
tools (was 256) because billable, sensitive-scope and destructive calls are classified `write`/`destructive`.

### Fixed — Critical / High
- **C-01 — Drive unreachable with the default presets**: `SCOPE_IMPLICATIONS` now maps `drive.readonly ⇒ drive.file`, and `workspace-rw` grants both scopes. `everything-ro` is regenerated from the read-tool catalogue (H-09) and now covers every read tool.
- **H-01 — ADC/service-account tokens broken in direct-REST adapters**: new shared `mintAccessToken()` (`src/auth/access-token.ts`) accepts both `GoogleAuth` (bare string) and `OAuth2Client` (`{ token }`); used by `rtdb.ts`, `remoteconfig.ts`, `cloud-ai.ts` and the proxy module.
- **H-02/H-03 — read tools with write scopes / billable calls labelled read**: Document AI inventory tools use `cloud-platform.read-only`; 14 billable tools (Gemini, Vertex, Vision, Language, Speech, TTS, Document AI OCR, BigQuery query) are `write` with a `billable: true` flag, excluded from READ_ONLY, the read cache and `readOnlyHint`. A startup warning lists read tools whose API exposes no read-only scope. `READ_ONLY=true` now strips write scopes from the Google consent request (M-09), replacing them with the read scopes they imply.
- **H-04 — `google_sheets_format_range` rejected `sheetId: 0`**: explicit nullish check, `NOT_FOUND` taxonomy.
- **H-05 — `google_cloud_logging_create_metric` used `monitoring.write`**: now `logging.write` (verified against the live Discovery document).
- **H-06 — `google_cloud_logging_delete_sink` malformed resource name**: now `projects/{p}/sinks/{s}`.
- **H-07 — `google_cloud_run_scale_service` patched non-existent v2 paths**: now `template.maxInstanceRequestConcurrency` / `template.scaling` with a matching mask.
- **H-08 — Keep tools used non-existent fields**: `update_note` writes `title` at the note level and `body.text`; `archive_note` now toggles `trashed` (the only lifecycle field on the Keep `Note` schema).
- **H-10 — `google_cloud_tasks_create_task` dropped `Content-Type`**: headers built once, both headers present.
- **H-11 — `google_docs_apply_format` double-nested `foregroundColor`**: now `foregroundColor.color.rgbColor`, empty masks rejected.
- **H-12 — Firestore `wrapValue` corrupted null/arrays/objects**: one shared `firestore-values.ts` handles `nullValue`, `arrayValue` and `mapValue`; both adapters use it.

### Fixed — Medium / Low
- **M-01** Classroom coursework write tools use `classroom.coursework.students`. **M-02** Vertex generate uses `publishers.models.generateContent` + `assertSafeVertexInputs`. **M-03** one shared facade-target resolver (`resolveMetaFacadeTarget`). **M-04** single-token / loopback HTTP no longer hard-binds `_account` to `default`. **M-05** RSVP no longer invents attendees; `NOT_FOUND` when absent. **M-06** `people.updateContact` sends the required `updatePersonFields` and preserves untouched fields. **M-07** developer-knowledge tools throw typed `AUTH_REQUIRED`. **M-08** only reads are retried (429 on writes is no longer retried). **M-11** `forms.create_watch` requires a Pub/Sub topic; dead `includeReadInValues` removed. **M-12** trace spans use one batch trace id and `crypto` randomness; documented 100-span cap. **M-13** Vision `imageUrl` restricted to Google-hosted origins. **M-14** daily digest accepts an IANA `timeZone`.
- **L-01** `/healthz` is a liveness-only `{status:'ok'}`. **L-02** unused scope constants / methods removed. **L-03** Gmail reply subject simplified. **L-04** smoke scripts now assert and CI runs both transports. **L-05** calendar events notify attendees. **L-06** DNS changes, sheet clears, script runs and rules releases are confirmation-gated. **L-07** Maps timezone rejects unparseable dates. **L-08** shared Gmail batch helper. **L-09** Remote Config uses an injectable fetch with `redirect:'error'`. **L-10/I-02** Node floor unified (24/26 LTS; CI pins 26.15.1). **L-11** Gmail filters require criteria + action. **I-04** `count-modes.mjs` asserts counts.

### Lint, resilience & final test gates
- **I-03 — lint gate:** added `oxlint` 1.98.0, `.oxlintrc.json` (`no-unused-vars` / `no-throw-literal` / `only-throw-error` errors, `no-explicit-any` warning), `npm run lint` and a CI step; six pre-existing unused-variable findings fixed. `typescript-eslint` was rejected because it refuses to run on TypeScript 7.1.2.
- **Gap 3.2-4 — `Retry-After`:** `normaliseError` now parses `Retry-After` (plain header objects and `Headers.get`) into `retryAfterMs`, and the engine prefers it for rate-limited reads (bounded to 30 s) over exponential backoff.
- **Gap 3.2-12 — RTDB paths:** `buildRtdbUrl` collapses duplicate slashes and strips an accidental trailing `.json` before appending the REST suffix.
- **T-4 / T-7 / T-8:** added the scope→handler consistency scan, single-token HTTP `_account` test and `PlatformChangeNotifier` runtime-shape test to `test/remediation.test.ts`.


### Post-remediation audit — 49 findings (`docs/review/07-…`)

Full remediation of the v0.8.0 post-remediation audit. Tool surface unchanged (363 curated / 67
modules / 389 with Discovery); READ_ONLY is now **239** (213 curated read + 26 Discovery).

- **Critical:** `headersToRecord()` materialises `Headers` before merging (C-01 — Gmail batch, Keep
  writes and the 12 authenticated Discovery entries no longer drop `Authorization`); HTTP `_account`
  binding is no longer hard-wired to `default` (C-02).
- **High:** repaired the Gmail batch path, Firebase Rules release, Forms watch, Maps Place Details,
  Vertex embed response, Document AI batch and Cloud Trace list contracts (H-01…H-07); corrected the
  Cloud Run/Tasks/Build, Chat and YouTube OAuth scopes (H-08…H-10); split the Drive `files.get` field
  mask and fixed the Sheets `timeZone` mask (H-11/H-12); proxy `list_tools` uses the read-only scope
  (H-13); generic `batchUpdate` tools are `destructive` (H-14); smoke DCR assertion is `201` (H-15).
- **Medium:** Sheets format sub-fields, BigQuery `insertErrors` and a 100 GiB spend cap, resource id
  fields, audit error-code redaction, billable Translate/Custom Search reclassification, daily-digest
  window, upstream `auth revoke`, fail-closed ADC alias, test typechecking (`tsconfig.test.json`),
  honest fetch-seam comments and proxy abort-signal forwarding (M-01…M-13).
- **Low:** RFC 9728 metadata fields, session cleanup API, unused exports, invalid scope, duplicate
  scopes/descriptions, firewall disabled rules, idempotency hints, `fontSize.unit`, HTTPS-only Cloud
  Tasks, empty PATCH guards, A1 title escaping, count assertions and doc drift (L-01…L-16).
- Also fixed a pre-existing `isWriteScope()` defect: Google's `devstorage.read_only` (dot form) was
  misclassified as a write scope and stripped from READ_ONLY consent.
- **Tests:** 332 tests across 24 files (was 225/9). The three `getRequestHeaders` stubs are now real `Headers`; chain assertions were added
  for the repaired Gmail/Rules/Document AI/Trace contracts and the fixed scopes; new tests cover the
  header helper, audit redaction and proxy read scope. CI adds `typecheck:test`; `count-modes.mjs` now asserts 239/389.


### P0 capability build (plan: `docs/review/10-implementation-plan.md`)

Implementing the P0 headline gaps from the v0.8.0 capability analysis (`docs/review/09-…`).
Tool surface grows to **378 curated / 69 modules** (223 read / 107 write / 37 destructive / 11
external_send); READ_ONLY is **249** (223 curated + 26 Discovery), total **404** registered.

- **P0 #1 — eventing foundation:** new `workspace:events` module with 13 tools — Workspace Events
  subscriptions (create/list/get/delete/reactivate), Gmail `watch`/`history.list`/`getProfile`,
  Drive `changes.list`/`getStartPageToken`, Calendar `events.watch`, Chat `spaceEvents.list` and
  Drive Activity `activity.query`. All request shapes verified against live Discovery documents;
  `drive.activity.readonly` added to the `workspace-read`/`everything-ro` presets.
- **P0 #2 — unified search:** new `google_workspace_search` workflow fans out to Gmail, Drive,
  Calendar, Chat and People via `runSteps`; new `google_chat_search_spaces` tool supplies the Chat
  leg; `workspacemcp.googleapis.com/mcp/v1` registered as an official proxy endpoint with fixed
  read-only scopes.
- **P0 #3 — modern-era MCP conformance:** `cacheHints` on `tools/list` (60 s public) and
  `resources/read` (5 s private) emit `ttlMs`/`cacheScope`; deterministic `tools/list` ordering for
  prompt-cache stability; `resourcesChanged` published on mutating tool success over the existing
  `subscriptions/listen` notifier bus. `server/discover` and `subscriptions/listen` remain SDK-served.
- **Tests:** `test/p0-capability.test.ts` covers registration, Discovery-derived shapes, fan-out,
  endpoint host gate, cache hints and notifier wiring. `count-modes.mjs` asserts 249/404.


### P1 #4/#5 — Gmail & Admin/identity completeness (plan tranche B)

Catalogue grows to **433 curated / 71 modules** (234 read / 137 write / 50 destructive / 12
external_send); READ_ONLY **260** (234 curated + 26 Discovery), total **459**.

- **P1 #4 — Gmail completeness:** new `workspace:gmail-complete` module with 21 tools — drafts
  list/get/update/delete/send, labels create/get/update/delete, message untrash/delete/batchDelete,
  thread delete/trash/untrash/modify, auto-forwarding read/write, IMAP/POP reads and `stop`.
  `gmail.messages.delete` and `gmail.settings.sharing` added to the write-scope taxonomy;
  irreversible deletes are `destructive`, auto-forwarding changes are `destructive`, draft sends
  are `external_send`.
- **P1 #5 — Admin & identity:** new `workspace:admin-identity` module with 34 tools — Directory
  user lifecycle (create/update/suspend/signOut/delete/undelete), user aliases, group CRUD and
  membership, org-unit CRUD, Groups Settings get/patch, Alert Center list/get/metadata/feedback
  and Cloud Identity device list/wipe/cancelWipe/blockUser/approveUser. High-blast-radius
  operations are `destructive`. Alert Center and Groups Settings read operations are classified
  `write` because their APIs expose no read-only OAuth scope.
- New shared `rest-helpers.ts` (Headers-safe bearer, status taxonomy, redirect guard, path-segment
  validation). All shapes verified against live Discovery documents fetched 2026-12-21.
- **Tests:** `test/p1-capability.test.ts` covers registration, Discovery-derived URLs/bodies,
  risk classification and redirect/abort wiring. `count-modes.mjs` asserts 260/459.


### P1 #6 — Cloud write paths (plan tranche B)

Catalogue grows to **463 curated / 72 modules**; READ_ONLY stays **260** (all new tools are
write/destructive); total **489** registered with the opt-in families enabled.

- New `cloud:write-paths` module with 30 tools across eight APIs: Compute instance lifecycle
  (create/delete/reset/setMetadata/setLabels), GKE node pools + cluster create, Cloud SQL instance
  lifecycle, Secret Manager create/addVersion/access, IAM service-account lifecycle + keys, Pub/Sub
  topic/subscription CRUD + pull/acknowledge, Cloud Run service create/update/delete and Cloud
  Functions create/update/delete. Shapes verified against 8 live Discovery documents fetched
  2026-12-21.
- **Opt-in gates:** Secret Manager write/access (`MCP_CLOUD_SECRET_WRITE`) and IAM service-account
  key creation (`MCP_CLOUD_IAM_KEY_WRITE`) default to `false`; the other 25 tools register by default.
  Secret payload access is `destructive` (confirmation-gated). All delete/wipe/reset operations are
  `destructive`.
- **Fixed a registration bug:** the P0/P1 modules added in earlier passes (`workspace:events`,
  `workspace:gmail-complete`, `workspace:admin-identity`, `workflow:workspace-search`) were missing
  from `DEFAULT_ENABLED_MODULES` and would not have registered under default config.
- `run` added to `WRITE_SCOPES`; `count-modes.mjs` enables the opt-ins so it asserts the full 260/489.
- **Tests:** `test/p1-cloud-write.test.ts` covers default opt-in gating, Discovery-derived paths
  (compute insert, Pub/Sub pull/ack, Secret Manager addVersion) and risk classification.


### P1 #7 — Security posture APIs (plan tranche B)

Catalogue grows to **484 curated / 73 modules**; READ_ONLY **268** (242 curated + 26 Discovery);
total **510**.

- New `cloud:security-posture` module with 21 tools across six APIs: Security Command Center
  (sources/findings/assets list, setState, setMute), IAM Policy Troubleshooter (`iam.troubleshoot`),
  Org Policy (policies/constraints list, get, getEffectivePolicy), Recommender (recommendations and
  insights list/get), Cloud Asset Inventory (searchAllResources, searchAllIamPolicies,
  analyzeIamPolicy) and Service Health (events/impacts list, getStatus, organization events).
- Scope/risk: SCC (`securitycenter`), Policy Troubleshooter / Recommender / Cloud Asset
  (`cloud-platform`) have no read-only variant, so their query tools are `write`; Org Policy
  (`organizationpolicy.readonly`) and Service Health (`servicehealth.readonly`) expose real read
  scopes and remain `read`. Both read scopes added to `everything-ro`.
- Moved `resourcePath()` into the shared `rest-helpers.ts` (used by both Cloud write and security
  modules). Shapes verified against 6 live Discovery documents fetched 2026-12-21.
- **Tests:** `test/p1-security-posture.test.ts` covers registration, Discovery-derived paths
  (SCC findings, Policy Troubleshooter tuple, org-policy suffix, asset search) and risk/scope
  classification. `count-modes.mjs` asserts 268/510.


### P1 #8 — Firebase user lifecycle (plan tranche B)

Catalogue grows to **507 curated / 74 modules**; READ_ONLY stays **268** (all new tools are
write/destructive); total **533** with opt-ins enabled.

- New `firebase:lifecycle` module with 23 tools across four APIs: Identity Toolkit account admin
  (lookup/update/delete/revokeTokens) and tenant CRUD + password/reCAPTCHA policy, App Check
  service config + debug-token CRUD, Crashlytics issues/events/reports (v1alpha, opt-in), and App
  Hosting backend CRUD. Shapes verified against 5 live Discovery documents fetched 2026-12-21.
- **Opt-in:** Crashlytics alpha tools gated by `MCP_FIREBASE_CRASHLYTICS_ALPHA` (default false);
  the other 19 tools register by default. All deletions are `destructive`; no tool is `read`
  because these APIs accept only `cloud-platform`/`firebase` scopes.
- `queryUrl()` moved into shared `rest-helpers.ts` (now used by the Cloud write, security posture
  and Firebase lifecycle modules).
- **Tests:** `test/p1-firebase-lifecycle.test.ts` covers default alpha gating, Discovery-derived
  paths (v1 account lookup, v2 tenant create, App Hosting create) and risk classification.
  `count-modes.mjs` asserts 268/533.


### P1 #9 — AI breadth (plan tranche B)

Catalogue grows to **525 curated / 75 modules**; READ_ONLY stays **268**; total **551**.

- New `ai:breadth` module with 18 tools: Gemini Batch API (batchGenerateContent, batch list/get/cancel),
  File Search stores (create/list/get), media upload + file delete, Vertex RAG corpora (create/list/delete),
  Vector Search indexes (create/list) and Agent Engine reasoning engines + sessions (create/list).
  Shapes verified against live Discovery documents fetched 2026-12-21 (generativelanguage v1beta,
  aiplatform v1). Gemini tools use `GOOGLE_API_KEY`; Vertex tools use cloud-platform OAuth.
- Billable/long-running tools (batch generate, File Search create, upload, RAG corpus create, index
  create, Agent Engine create) are `write` + `billable: true`; no tool is `read`.
- **Context caching** (`cachedContents`) is absent from the published v1beta Discovery document as of
  2026-12-21 and is documented as such rather than invented. Veo video generation is reachable via
  the existing `google_vertex_generate_content` with a Veo publisher model path.
- **Tests:** `test/p1-ai-breadth.test.ts` covers registration, API-key gating, Discovery-derived paths
  (Gemini batch, Vertex RAG corpus, Agent Engine session) and billable classification.


### P1 #10 — Analytics & marketing breadth (plan tranche B)

Catalogue grows to **541 curated / 76 modules**; READ_ONLY stays **268**; total **567**.

- New `services:analytics-breadth` module with 16 tools: YouTube Analytics `reports.query`, GA4 Admin
  property CRUD + data streams / custom dimensions / conversion events, Search Console site +
  sitemap management + URL inspection, and Gmail Postmaster Tools domain reputation. Shapes verified
  against 4 live Discovery documents fetched 2026-12-21. All tools are `write`/`destructive` because
  these APIs accept only write-capable scopes even for queries.
- **Tests:** `test/p1-analytics-breadth.test.ts` covers registration, Discovery-derived paths (YT
  Analytics reports, Search Console sitemap submit, Postmaster domainStats:query) and risk classes.


### P2 #11 — Workspace completeness (plan tranche C)

Catalogue grows to **564 curated / 77 modules**; READ_ONLY stays **268**; total **590**.

- New `workspace:completeness` module with 23 tools: Drive `files.export`, shared-drive CRUD +
  hide/unhide, permission create/update, comment/reply edit+delete, access proposals list/resolve;
  Slides `pages.getThumbnail`; Sheets `values.batchGet`/`batchUpdate` + `get` with `includeGridData`;
  Meet recordings / smart notes / space members. Shapes verified against 4 live Discovery documents
  fetched 2026-12-21. All tools are `write`/`destructive` (write-capable scopes only).
- **Tests:** `test/p2-workspace-completeness.test.ts` covers registration, Discovery-derived paths
  (Drive export, Sheets batch ranges, Meet recordings) and risk classes.


### P2 #12 — Maps breadth (plan tranche C)

Catalogue grows to **572 curated / 78 modules**; READ_ONLY **276** (250 curated + 26 Discovery);
total **598**.

- New `maps:breadth` module with 8 API-key tools: Places Autocomplete + photo media, Solar building
  insights / data layers / GeoTIFF, Roads snapToRoads / nearestRoads, and Geolocation. Shapes
  verified against live Discovery documents fetched 2026-12-21 (places v1, solar v1, roads v1);
  Geolocation's REST contract documented (no published Discovery doc). All tools are `read` with
  no OAuth scopes; API keys stay in `X-Goog-Api-Key` headers (LOW-001).
- **Tests:** `test/p2-maps-breadth.test.ts` covers registration, autocomplete field mask, Solar
  dotted query params, Geolocation key-in-header, and read/no-scope invariants.


### P2 #13 — Cloud ops extras (plan tranche C)

Catalogue grows to **596 curated / 79 modules**; READ_ONLY stays **276**; total **622**.

- New `cloud:ops-extras-v2` module with 24 tools: Monitoring notification channels, Logging
  `entries.write` + metric update, Cloud Scheduler job CRUD + pause/resume, Cloud Tasks queue/task
  management, Cloud Build triggers, Artifact Registry versions, BigQuery load jobs + `tabledata.list`,
  and GCS object metadata update / compose / IAM policy. Shapes verified against 8 live Discovery
  documents fetched 2026-12-21. BigQuery load jobs are `write` + `billable`; deletions are
  `destructive`.
- **Tests:** `test/p2-cloud-ops-extras.test.ts` covers registration, Logging/BigQuery/GCS chain
  assertions, Scheduler/Tasks suffixes and risk/billable classification.


### P2 #14 — Classic + premium AI extras (plan tranche C)

Catalogue grows to **609 curated / 80 modules**; READ_ONLY stays **276**; total **635**.

- New `cloud:classic-ai-extras` module with 13 tools: Translation v3 batch/document/detect/supported
  languages, Vision asyncBatchAnnotate + files.annotate, Speech longrunningrecognize + operation
  poll, TTS voices.list + synthesizeLongAudio, and Natural Language v2 classify/moderate/syntax
  (syntax via annotateText extractSyntax). Shapes verified against 5 live Discovery documents fetched
  2026-12-21. All tools are `write` (billable where noted) because these APIs accept only
  write-capable scopes.
- **Tests:** `test/p2-classic-ai-extras.test.ts` covers registration, Discovery-derived paths
  (batch translation, speech long-running, vision async, NL moderate) and billable classification.


### P2 #15 — Discovery manifest expansion (plan tranche C)

Catalogue: **609 curated / 80 modules** plus **80 approved Discovery entries** (was 26); READ_ONLY
**319** (250 curated + 69 Discovery); total **689** registered with write-enabled.

- `config/discovery-approved.json` expanded from 26 to 80 entries across the previously missing
  services: Gmail (labels/threads/drafts/messages), Drive (files/comments/permissions/revisions/
  about/shared drives), Chat (spaces/messages/members), People (connections/contact groups/other
  contacts), Slides, Docs, Forms, Keep, Meet, Classroom, Search Console, Cloud Billing, GKE, Pub/Sub,
  IAM, Secret Manager, Vertex AI, Translation v3, Logging, Monitoring, Compute, Storage, BigQuery,
  Cloud Run, Cloud Functions, Cloud Build, Artifact Registry, DNS, Spanner, Bigtable, AlloyDB,
  Redis, Cloud Asset, Org Policy, SCC, Recommender, Service Health, Workspace Events, Drive
  Activity, Admin Directory, Alert Center, Cloud Identity, App Check, App Hosting, Postmaster and
  GA4 Admin. Every entry was generated from live Discovery documents fetched 2026-12-21
  (methodId/httpMethod/path/rootUrl/scope verified, 0 schema errors, 0 duplicates).
- Entries whose API exposes a read-only scope are `read`; entries whose only accepted scope is
  write-capable (e.g. Pub/Sub, IAM, Secret Manager) are `write` with that scope so READ_ONLY never
  advertises them.
- **Tests:** updated `test/v050-modules.test.ts` manifest assertions for the 80-entry expanded
  manifest (risk/scope invariants + new entry checks).


### P3 #16 — MCP Apps interactive result resources (plan tranche D)

Tool counts unchanged (609 curated / 80 modules; 80 Discovery entries; READ_ONLY 319; total 689).

- New `src/server/ui-resources.ts` registers three `ui://` MCP Apps resources
  (`ui://sheets/table`, `ui://bigquery/table`, `ui://analytics/chart`) with
  `text/html;profile=mcp-app` self-contained table/chart shells.
- Tool results for `google_sheets_read_range`, `google_bigquery_query` and
  `google_analytics_run_report` now include a `resource_link` content block and
  `_meta.ui.resourceUri` pointing at the matching view, via a shared `toolResultEnvelope`
  helper in `create-server.ts`. Clients without MCP Apps support ignore the extra block.
- **Tests:** `test/p3-mcp-apps.test.ts` covers view declarations (ui:// URI, mime type,
  self-contained HTML), `resource_link`/`_meta` extras, resource registration and server wiring.


### P3 #17 — Licensing, Chrome Management, Apps Marketplace, Classroom rosters (plan tranche D)

Catalogue grows to **635 curated / 81 modules**; READ_ONLY **332** (263 curated + 69 Discovery);
total **715**.

- New `workspace:premium-suite` module with 27 tools: Licensing license assignments
  (list/get/assign/update/remove), Chrome Management telemetry devices/users, browsers, profiles,
  enrollment tokens and attention reports, Apps Marketplace customer/user licenses, and Classroom
  rosters/invitations/guardians (students, teachers, invitations, user profiles, guardians and
  guardian invitations). Shapes verified against 4 live Discovery documents fetched 2026-12-21.
- Chrome Management read tools use the `chrome.management.*.readonly` scopes and stay `read`;
  Licensing, Apps Marketplace and Classroom roster/guardian writes are `write`/`destructive`.
  New read scopes added to `everything-ro`; write scopes added to `WRITE_SCOPES`.
- **Tests:** `test/p3-premium-suite.test.ts` covers registration, Discovery-derived paths (licensing
  insert, Chrome telemetry, Classroom guardians/invitations) and risk/scope classification.


### P3 #18 — Operator reliability & governance controls (plan tranche D)

Tool counts unchanged (635 curated / 81 modules; 80 Discovery entries; READ_ONLY 332; total 715).

- **Per-tool policy file (`MCP_POLICY_FILE`):** JSON rules (`effect: allow|deny|confirm`,
  `maxArgumentBytes`, `denyArgPatterns`) enforced inside `ExecutionEngine`; hot-reloaded on mtime
  change and **fail-closed** on invalid content.
- **Dry-run mode (`MCP_DRY_RUN`):** mutating tools return a validated plan instead of executing.
- **Idempotency keys:** client-supplied `_idempotencyKey` replays the earlier result for mutating
  tools within `MCP_IDEMPOTENCY_TTL_MS` instead of re-executing.
- **Circuit breaker:** `MCP_CIRCUIT_BREAKER_FAILURES` / `MCP_CIRCUIT_BREAKER_COOLDOWN_MS` (default
  disabled) open per service after repeated upstream failures.
- **Audit sink (`MCP_AUDIT_SINK_PATH`):** best-effort JSONL audit records appended per tool outcome.
- **Metrics + OTLP:** `/metrics` Prometheus endpoint (`MCP_METRICS_ENABLED`, authenticated), plus
  optional periodic OTLP/HTTP JSON push to `MCP_OTLP_ENDPOINT`.
- **Readiness:** `/readyz` probe checks token-store path accessibility (distinct from `/healthz`).
- Request-size limits were already enforced via `MCP_MAX_BODY_BYTES` (HTTP 413) and `Retry-After`
  was implemented earlier — both verified and documented.
- **Tests:** `test/p3-reliability.test.ts` covers all primitives, engine dry-run/idempotency,
  policy fail-closed behaviour and the `/readyz` + `/metrics` endpoints.

### Docs & tests
- Corrected stale counts/presets/module-count statements in README, setup, catalog, architecture, requirements, implementation-roadmap and security-architecture docs; documented client-scope granularity and READ_ONLY scope stripping.
- Added `test/remediation.test.ts` (catalogue invariants, token-shape, Firestore boundary values, confirmation matrix); updated existing tests for the new risk levels and method paths. All source/test files pass `node --experimental-strip-types --check`.

## [0.8.0] — 2026-12-21

The **leftovers-cleanup release** responding to the v0.7.1 re-audit: every open finding is closed — RES-001 (delete→re-register race), RES-003 (docs drift), LOW-001 (query-string API keys) and INFO-001 (all 367 `as any` casts eliminated). Tool surface unchanged (363 tools / 67 modules). The cast removal surfaced and fixed **two genuine latent bugs** that `as any` had been hiding (see Fixed — latent).

### Fixed — Security (OAuth lifecycle linearisation)
- **RES-001 — fire-and-forget token-store purge on `DELETE /oauth/register/{client_id}` (`src/auth/authorization-server.ts`)**: the Google token-alias purge (`googleRelay.deleteAccount`) was dispatched `void purge.catch(...)` — a re-registration of the same client_id within the milliseconds before the async file deletion landed could still race it. The DELETE branch is now **`async`** and awaits the purge (bounded by `ALIAS_PURGE_TIMEOUT_MS = 5 s` — never an unbounded hang), tracked in a per-alias `aliasPurges` barrier map; a concurrent CIMD re-registration of the same client_id **awaits the barrier before onboarding** (`registerClientMetadata` is async and linearises first). The delete → re-register sequence is now strictly serialised. Regression test: a deliberately stalled purge proves neither the 204 nor the re-registration 201 is delivered while the purge is in flight.

### Fixed — Low (API key exposure in URLs)
- **LOW-001 — query-string API keys (`src/discovery/rest-adapter.ts`, `src/integrations/services/services.ts` ×4, `src/integrations/maps/maps.ts`, `src/integrations/maps/maps-extra.ts` ×4)**: all 10 remaining `?key=` callsites now send `GOOGLE_API_KEY` / `GOOGLE_CSE_KEY` as the **`X-Goog-Api-Key` header** — request URLs (and anything logging or caching them) no longer contain the secret. Endpoints covered: Maps legacy web services, Street View metadata, Weather, Air Quality, Pollen, Translate v2 languages, Programmable Search, Books ×2, and every Discovery REST adapter tool (generated tools with OAuth continue to use bearer headers as before).

### Fixed — Info (type-safety backlog)
- **INFO-001 — all 367 `as any` casts eliminated from `src/`** (verified: `grep -ro ' as any' src/` → 0). Root cause fixed first: `ExecutionContext.getAuthClient` (and the engine/create-server/proxy plumbing) is now typed `Promise<GoogleAuth | OAuth2Client>` (`GoogleAuthClient` in `src/integrations/types.ts`) instead of `Promise<unknown>` — the 305 `auth as any` client constructions at googleapis callsites became directly assignable. The ~60 response/requestBody casts were removed and the six load-bearing mismatches fixed with precise types (googleapis `Schema$*` interfaces, e.g. `firestore_v1.Schema$Value` for Firestore value wrapping).

### Fixed — Latent bugs surfaced by the cast removal (behaviour-relevant)
- **`google_firestore_update_document` (`src/integrations/firebase/firebase-extra.ts`)**: the `updateMask` was nested **inside the document body**, where the Firestore API ignores it — the patch ran **unmasked**, i.e. REPLACED the document with only the supplied fields (silent data loss of other fields, contradicting the tool's "leaves other fields untouched" promise). Now sent as the flattened `'updateMask.fieldPaths'` query param the endpoint actually honours. Regression test asserts the param shape.
- **`google_slides_create_slide` (`src/integrations/workspace/docs-sheets-slides-extra.ts`)**: the TITLE placeholder lookup read `el.placeholder` — a property that does not exist on `Schema$PageElement` (it lives on `el.shape.placeholder`) — so the optional `title` argument was **never inserted**. Fixed path + regression test (createSlide → get → insertText into the title placeholder's objectId).
- **`google_proxy_call_tool` auth bridge (`src/integrations/mcp-proxy/proxy-module.ts`)**: the previous `as any`-adjacent structural cast assumed `getAccessToken()` always resolves `{ token }`; `GoogleAuth` (ADC deployments) resolves the **bare token string**, so ADC-backed proxy calls always threw AUTH_REQUIRED. Both shapes are now handled explicitly.

### Docs
- **RES-003**: the v0.7.1 entry's test count for `test/v071-remediation.test.ts` corrected 14 → 16.

### Tests
- 225 tests passing across 9 files (historical v0.7.1 figure; see the post-remediation section below for the current count): +1 RES-001 delete/re-register linearisation, +1 LOW-001 header-vs-URL assertion (Maps), +1 Firestore mask shape, +1 Slides title-placeholder path. OAuth AS `manageClient`/`registerClientMetadata` are now async — all direct test call sites awaited (four test files updated accordingly).
- Gates on Node v24.23.0 (historical v0.7.1): `tsc --noEmit` clean, 225/225 tests, `npm run build` clean, `npm audit --omit=dev --audit-level=high` → 0 vulnerabilities.

### Migration notes
- `manageClient()` and `registerClientMetadata()` on `OAuthAuthorizationServer` now return Promises (the HTTP routes already awaited everything — only direct library callers notice). `DELETE /oauth/register/{client_id}` may take up to ~5 s longer when a token-store purge is slow. `google_firestore_update_document` now performs a true masked patch (previously it replaced the whole document); `google_slides_create_slide` with `title` now actually inserts the title. No environment variables changed.

## [0.7.1] — 2026-12-21

The **audit-response release** for the v0.7.0 read-only engineering & security audit (1 Critical build-breaking regression / 3 High / 7 Medium / 7 Low / 3 Info). Remediation batch T-001 through T-015; tool surface unchanged (363 tools / 67 modules).

### Fixed — Critical (build regression introduced by the v0.7.0 hardening pass)
- **CRIT-001 / T-001 — undefined identifier `FIREBASE_DATABASE_RO` (`src/auth/types.ts:98-99`)**: the SCOPE_IMPLICATIONS entries for `firebase` / `firebase.database` referenced a constant that only existed as a local in `rtdb.ts` (`FIREBASE_DATABASE_READ` here) — `tsc`, the build and every runtime import of `src/auth/types.ts` (security-regression tests, oauth-manager, CLI auth, HTTP transport) failed with TS2304/ReferenceError. Both entries now reference the declared `FIREBASE_DATABASE_READ`.

### Fixed — High (multi-tenant & OAuth security)
- **HIGH-001 / T-002 — stateless HTTP resource-subscription collision (`src/server/resources.ts`)**: subscriptions are now keyed by `accountId\0sessionId` (instead of `sessionId ?? 'stateless'` alone). On stateless Streamable HTTP deployments every user previously funnelled into ONE shared entry — user B's URIs were inserted under user A's accountId, cross-tenant `resources/updated` broadcasts and unsubscribe/cap-exhaustion were both possible. `unsubscribe()` now only touches the caller's own account-scoped entry; `clearSession()` drops every account's entry for that session id.
- **HIGH-002 / T-003 — OAuth client deletion left claimable state (`src/auth/authorization-server.ts`)**: `DELETE /oauth/register/{client_id}` now purges the deleted client's in-flight pending browser authorizations and unexpired authorization codes (previously only refresh/access tokens were cleaned) AND deletes the deterministic Google token-store alias via a new optional `GoogleRelay.deleteAccount` hook (wired to the new `OAuthManager.deleteAccount` → `EncryptedFileTokenStore.delete`). A re-registration of the same caller-chosen CIMD client_id can no longer inherit the previous lifecycle's flows, codes or stored Google refresh tokens.
- **HIGH-003 / T-004 — non-atomic `pending.delete()` in `/oauth/callback/google`**: the pending flow is now consumed IMMEDIATELY after the existence check — before the `await exchangeCode(...)` yield. Two concurrent callbacks carrying the same state can no longer both pass the check and race two upstream Google token exchanges.

### Fixed — Medium
- **MED-001 / T-005 — prompt completions enumerate all tenants (`src/server/prompts.ts`)**: account-argument autocompletion is scoped to the request-bound account (`getRequestAccount()`); a bound user only ever completes their own alias instead of the whole token-store roster.
- **MED-002 / T-008 — unsigned-CIMD 401 message (`src/auth/authorization-server.ts`)**: the error text no longer instructs callers to use a registration access token that was never issued for unsigned CIMD clients; it now accurately states such clients are immutable (register a different client_id or re-post with a signed software_statement).
- **MED-003 / T-009 — reverse-proxy rate-limit buckets (`src/transport/http.ts`, `src/config/env.ts`, `.env.example`)**: new opt-in `MCP_TRUST_PROXY_HOPS` (default 0 = never trust `X-Forwarded-For`). With N trusted hops the client IP is taken N entries from the RIGHT of the header (only IP-shaped values qualify — a spoofed string can never mint buckets), giving proxied clients distinct rate-limit buckets on the `/oauth/*` and `/mcp` surfaces.
- **MED-004 / T-006 — silent `everything-ro` fallback (`src/transport/http.ts`)**: an unknown `MCP_HTTP_OAUTH_GOOGLE_PRESET` (e.g. `calendar_read` typo) now FAILS startup with the list of valid presets instead of silently widening the Google consent screen to all 28 restricted read scopes.
- **MED-005 / T-010 — `discovery manifest add` wiped corrupt manifests (`src/cli/discovery.ts`)**: only `ENOENT` starts a fresh manifest; corrupt JSON / schema-mismatch now aborts with a descriptive error instead of resetting to `{version:1,entries:[]}` and overwriting every previously approved entry.
- **MED-006 / T-011 — missing AbortSignal on Discovery fetches (`src/discovery/discovery-engine.ts`, `src/cli/discovery.ts`)**: `google_meta_discover_apis` / `google_meta_inspect_api` forward `ctx.abortSignal` to their fetches; the CLI `list`/`inspect` fetches use `AbortSignal.timeout(15_000)`.
- **MED-007 / T-007 — `SERVER_VERSION` stale at 0.6.1**: new `src/version.ts` reads the version from `package.json` (import attribute) and is the single source of truth for `serverInfo.version` and the official-Google-MCP proxy client version (previously hardcoded `0.1.0`, INFO-003). `create-server.ts` re-exports it for import compatibility.

### Fixed — Low / Info
- **LOW-001 (partial) / T-014 — HTTP 501 marked retryable**: every direct-REST adapter (`maps.ts` ×7, `maps-extra.ts` ×2, `services.ts` ×5, `gemini.ts` ×3, `gemini-extra.ts` ×2, `cloud-ai.ts`) now uses the same taxonomy as the Discovery adapters: `429 || (>= 500 && !== 501)` — 501 Not Implemented is never retried. (The remaining LOW-001 item — migrating `?key=` query-string API keys to `X-Goog-Api-Key` headers — is deferred to v0.8.0.)
- **LOW-003 — `auth help` preset list is derived dynamically** from `Object.keys(SCOPE_PRESETS)` (firebase-read / firebase-admin can no longer go missing from the printed list).
- **LOW-004 — CLI `--max-methods` wired and `--limit` slicing localised**: `discovery inspect` honours `--max-methods` (with a truncation notice); `discovery list` no longer sends the unsupported `limit` query param to Discovery Directory v1.
- **LOW-005 — `oauthServer.close()` now runs in HTTP shutdown** (sweep interval cleared after the state flush).
- **LOW-006 — `McpTaskManager` bounded (MAX_TASKS = 5_000, oldest evicted) and `clear()` is invoked on HTTP shutdown** alongside the response-cache purge.
- **LOW-007 — registration access tokens are hashed at rest**: `RegisteredClient` now carries `registrationAccessTokenHash` (SHA-256); snapshots persist only the digest, the raw value exists in memory and is returned exactly once in the RFC 7591 201 response. Digest-based comparison keeps PUT/GET/DELETE working for restored clients; legacy v0.7.0 snapshots are migrated on load.
- **INFO-002 — `FileOAuthStateStore` logger actually used** (debug-level load/persist observability).
- **T-015 — decrypt-path scrypt memoisation (`src/auth/crypto-envelope.ts`)**: derived keys are memoised by `hash(masterKey)+salt` (LRU 4) for decryptions — repeated reads of the same encrypted file no longer re-run scrypt (N=16384, ~50-100 ms) on every token-store lookup (`resolveAuthClient` alone did two per tool call). The encrypt path stays uncached (fresh random salt per write).

### Tests
- New **`test/v071-remediation.test.ts`** (16 tests) covering this batch: the FIREBASE_DATABASE_RO regression, stateless multi-account subscription isolation, concurrent Google-callback single-exchange, client-DELETE purge (pending/codes/Google alias via deleteAccount), deleted-client_id re-registration inheritance, registration-token hashed-at-rest + restored-token authentication, preset whitelist rejection at startup, MCP_TRUST_PROXY_HOPS bucket separation (hops=1 vs spoofed headers vs hops=0), manifest-add ENOENT-only semantics (corrupt file never wiped), version parity (`SERVER_VERSION === package.json`), 501-never-retryable, and the 5 000-task cap with `clear()`.
- **The v0.7.0 suite could not run at all** (CRIT-001 broke the module graph on import — the v0.7.1 CI gate on Node 24 is the first green run): `tsc --noEmit` clean, **221 tests passing across 9 files**, `npm run build` clean, `npm audit --omit=dev --audit-level=high` → 0 vulnerabilities, STDIO smoke boot verified (`readOnly: true`). One latent v0.7.0 test bug fixed (SEC-003 alias test registered redirect URIs that failed RFC 6749 exact matching and made the helper throw).

### Migration notes
- `MCP_TRUST_PROXY_HOPS` is new and defaults to 0 (no behaviour change unless set). `MCP_HTTP_OAUTH_GOOGLE_PRESET` typos now abort startup instead of widening the consent screen. Deleted OAuth clients take their pending flows, codes and stored Google alias with them. Unsigned CIMD clients are immutable by design (as the error now says). Restored OAuth clients no longer echo their registration access token in RFC 7592 PUT responses (only the digest persists); the token presented to the management endpoints still works.

## [0.7.0] — 2026-12-21

The **security-hardening release** responding to the v0.6.1 read-only audit (2 Critical / 6 High / 8 Medium / 5 Low / 3 Info findings). One risk-level reclassification (see below) plus a dedicated security regression suite; 205 tests across 8 files.

**Release note — prebuilt `dist/` is no longer shipped in the archive** (it predates these fixes and `.gitignore` already excludes it): run `npm install && npm run build` on Node ≥ 24 before starting the server (`npm start` executes `dist/index.js`).

### Fixed — Critical (SSRF / OAuth bearer exfiltration)
- **SEC-001 — Firebase RTDB `databaseUrl` allowlist (`src/integrations/firebase/rtdb.ts`):** `google_firebase_rtdb_get_data`/`set_data`/`delete_data` no longer accept arbitrary caller-supplied URLs. `databaseUrl` must be `https:`, carry no userinfo/query/fragment, and its hostname must match `<instance>[.<region>].firebaseio.com` / `.firebasedatabase.app`; validation runs **before** any token is minted, and all RTDB REST fetches now use `redirect: 'error'`. Previously exploitable in the default `READ_ONLY=true` posture via prompt injection (live `firebase.database.readonly` bearer token exfiltration to attacker hosts / cloud metadata).
- **SEC-002 — Vertex AI streaming URL guards (`src/integrations/cloud/cloud-ai.ts`):** `google_vertex_generate_content_stream` (and `google_vertex_embed_text`) validate `region` (`[a-z0-9-]`), `project` (project id / number), and `model` against strict character allowlists before any auth, percent-encode the model path segment, assert the constructed URL lands on `<region>-aiplatform.googleapis.com`, and fetch with `redirect: 'error'`. Previously a crafted `region` could redirect the hostname and forward the live `cloud-platform.read-only` bearer token to an arbitrary host — also live in `READ_ONLY=true`.

### Fixed — High (broken access control / policy bypass)
- **SEC-003 — OAuth AS cross-client token clobber & CIMD hijack (`src/auth/authorization-server.ts`):** the Google token-store alias is now derived from the client's **unique `client_id`** (hash-prefixed, `oauth-<12hex>`) instead of the shared human-chosen `client_name` — two distinct clients with the same name can no longer overwrite each other's stored Google tokens. Unauthenticated re-posts of an existing **unsigned** CIMD client are rejected (401) — redirect-URI hijacking now requires the registration access token (PUT `/oauth/register/{id}`) or a validly-signed `software_statement`, whose `client_id` claim must also match the outer document.
- **SEC-004 — MCP task account isolation (`src/server/tasks.ts`):** `google_task_list` / `google_task_get` / `google_task_cancel` now filter by `ctx.accountId` — one authenticated user can no longer view, poll (with the victim's stored credentials), or cancel another user's Vertex AI LRO job handles.
- **SEC-005 — `google_proxy_call_tool` confirmation gate (`src/integrations/mcp-proxy/proxy-module.ts`):** reclassified `write` → **`external_send`** (upstream tool sets include destructive operations and external messaging), so `REQUIRE_CONFIRMATION=true` gates it and `READ_ONLY=true` blocks it; the caller-selectable `scopes` override was **removed** from both proxy tools — each endpoint family now uses its fixed least-privilege default scope, closing the scope-escalation path. Risk split is now 230 read / 94 write / 29 destructive / 10 external_send.
- **SEC-006 — Discovery SSRF & cache path traversal (`src/discovery/discovery-engine.ts`, `src/cli/discovery.ts`):** `apiName` (`[a-z0-9-]`) and `version` (`[a-z0-9._-]`) are strictly validated and percent-encoded (shared `buildDiscoveryDocUrl`), the URL is asserted on `*.googleapis.com`, and on-disk cache filenames sanitise **both** parts with a `path.resolve` containment check — `version: "../../package"` can no longer read/overwrite `.json` files outside `DISCOVERY_CACHE_DIR`, and crafted `apiName`s can no longer probe arbitrary HTTPS hosts.
- **BUG-001 — OAuth scope-implication matching (`src/auth/oauth-manager.ts`, `src/auth/types.ts`):** scope checks now honor Google's implication semantics via a curated map (`cloud-platform` ⇒ `cloud-platform.read-only` + GCP read scopes; `documents`/`spreadsheets`/`presentations`/`calendar.events`/`tasks`/`keep` write scopes ⇒ their `.readonly` variants; `firebase` ⇒ `firebase.readonly` + `firebase.database.readonly`; `firebase.database` ⇒ `firebase.database.readonly`; `gmail.modify` ⇒ `gmail.readonly`; full `drive` ⇒ `drive.readonly` + `drive.file`). `workspace-rw`, `gcp-platform-read` and `firebase-admin` presets now satisfy the read tools they cover instead of failing with false `SCOPE_DENIED`. `everything-ro` now includes `cloud-platform.read-only` so Cloud Run / Compute / GKE / Functions / Spanner / Bigtable / KMS / Vertex AI / Firestore reads pass.
- **SEC-007 — OAuth routes behind rate limiting & Origin checks (`src/transport/http.ts`):** `/oauth/register`, `/oauth/client-metadata`, `/oauth/authorize`, `/oauth/token` and `/oauth/revoke` are now rate-limited **per IP before authentication resolves a subject** (previously they executed ahead of `isOriginAllowed`/`rateLimiter.consume` entirely, leaving registration and token endpoints unthrottled). Browser-redirect endpoints (`/oauth/authorize`, `/oauth/callback/google`) keep their Origin exemption.

### Fixed — Medium (state integrity & isolation)
- **SEC-008 — OAuth AS state hygiene:** plaintext `client_secret` is returned exactly once in the RFC 7591 201 response and then deleted from the in-memory client (previously spread into `snapshot()` and persisted to disk — contradicting the documented "hashed at rest"); the snapshot serialises an explicit field set so no secret can leak through future field additions. All token maps (authorization codes, access tokens, refresh tokens) are now **keyed by SHA-256 digests** — raw bearer/refresh/code values never appear in map keys or persisted state, and lookups are O(1). A 60-second sweep expires used codes, expired access tokens, revoked/expired refresh tokens and stale pending authorizations, and hard caps (10k clients / 10k codes / 50k access / 50k refresh / 1k pending) evict the oldest entries so memory stays bounded.
- **SEC-009 — Refresh-token rotation (OAuth 2.1):** every `refresh_token` grant issues a **new** refresh token and kills the presented one; replaying a recently-rotated token is detected (10-minute window) and revokes the client's **entire token family**.
- **SEC-010 — Authorization-code replay now purges cached reads:** `revokeTokensForClient` fires `onTokensRevoked(accountAlias)` like explicit revocation / client deletion, so the RFC 6749 §4.1.2 replay path also purges that alias's response cache.
- **BUG-002 — Graceful shutdown flushes debounced OAuth state:** `OAuthAuthorizationServer.flush()` persists any pending 250 ms-debounced state before the HTTP transport closes (`SIGTERM`/`SIGINT`); `FileOAuthStateStore.save()` now rejects on failure instead of swallowing writes (callers log).
- **BUG-003 — Resource subscriptions are account-scoped:** `ResourceSubscriptionTracker` binds every subscription to the requesting account; `urisForService(service, accountId)` only broadcasts `resources/updated` to the *mutating* account's subscribed URIs (previously alice's mutation notified bob's subscriptions). Added `clearSession()` for transports plus per-session (50 URI) and total (5k session) caps.
- **BUG-004 — Caller cancellation propagates:** `create-server.ts` forwards the SDK request's abort signal into `ExecutionEngine.execute()`, so a cancelled MCP request stops the upstream call instead of running to `MCP_TOOL_TIMEOUT_MS`.
- **BUG-005 — Gemini Files API path traversal:** `google_gemini_get_file`'s `fileUri` accepts exactly one safe segment (`^files\/[A-Za-z0-9_-]+$`) — `files/../../other-endpoint` can no longer steer the API key onto unintended paths.
- **SEC-011 — Redirect-URI fragment/credential rejection:** `isValidRedirectUri` rejects fragments on both branches and userinfo on loopback `http:` URIs (the error message already claimed this; now the code does too).

### Fixed — Low / Info (consistency, docs, dead code)
- **API-001 — All 12 `requiredScopes` declaration mismatches aligned** with the handlers' actual `getAuthClient()` calls (YouTube ×5 now declare `youtube.readonly`; Dataflow / IAM policy / Hosting releases / Admin-SDK config / Remote Config template declare only what they request; `google_script_run_function` declares `script.scriptapp` only; `google_groups_create_group` declares `cloud-identity.groups` only).
- **BUG-006 — `MCP_HTTP_PUBLIC_URL` normalisation:** trailing slashes are stripped once at the base-URL assignment (no more `//oauth/callback/google` artifacts) and the RFC 9728 `resource` field now advertises the MCP endpoint itself (`…/mcp`) when a public URL is configured.
- **LOG-001 — Expanded Pino redaction:** top-level `password`/`secret`, `x-api-key` headers, `code`/`code_verifier`, `software_statement`, `id_token`, `registration_access_token`, `x-goog-api-key` (+ `*.` variants) are redacted in addition to the previous set.
- **DEAD-001 — Dead code removed:** unused `fetchFn` parameter on `createProxyModule` (and its `void` silencer), unused `CLOUD_PLATFORM_RO` constant in `admin-suite.ts`, unused `oauthManager` binding in `resources.ts`, legacy `'script'` entry in `WORKSPACE_DATA_SERVICES` (all tools use `apps_script`), and the unused `sha256Hex`-era `timingSafeLookup` in the authorization server. Added the missing **self-recursion guard** on `google_meta_invoke_tool` (both in the facade resolution and the meta-module handler).
- **INFO-002 — `verifySoftwareStatement` uses the injected clock** for `exp`/`nbf` checks (testable time control).
- **DOC-001 — `docs/security-architecture.md` updated** to match reality: secrets-hashed-at-rest is now actually true, cache invalidation documented as service-scoped (not wholesale), Node floor (`>=24.0.0` engines / 26.15.1 CI+Docker) stated accurately, and the v0.6.x/v0.7.0 controls (FileOAuthStateStore, CIMD, MCP_DEFERRED_TOOLS, `google/tool_chunk`, RTDB/Vertex/Discovery SSRF guards, OAuth throttling) are documented.
- **INFO-003 — stale prebuilt `dist/` removed from the archive** (see release note above).

### Tests
- New **`test/security-regression.test.ts`** covering the P0–P2 fixes: RTDB/Vertex/Discovery SSRF allowlists, MCP task account isolation (manager + tool level), proxy confirmation gate & fixed scopes, scope-implication semantics across presets, OAuth AS alias uniqueness / CIMD overwrite protection / fragment rejection / plaintext-secret-free snapshots / code-replay cache purge / refresh rotation with family revocation, resource-subscription scoping, Gemini path traversal, facade self-recursion, and live HTTP rate limiting on the OAuth endpoints (429 + `Retry-After`). Existing alias/rotation assertions in `v050`/`v060` suites updated for the new (intended) alias and rotation semantics; the `v060` suite gained a code-replay purge case. Totals: 205 tests across 8 files.

### Migration notes
- OAuth clients re-authorize after upgrade: token-store aliases changed from `oauth-<client_name>` to `oauth-<hash(client_id)>`, previously issued local refresh tokens are invalidated (hash-keyed maps), and rotated refresh tokens must be persisted per refresh grant response. `google_proxy_call_tool` callers must pass `_confirm: true` and can no longer select OAuth scopes. The `scopes` input field on `google_proxy_list_tools` is gone. Users of the RTDB/Vertex/Discovery tools must pass values matching the new allowlists (all real-world values already do).

## [0.6.1] — 2026-12-21

The **audit-response release**: six critical security/logic fixes, a hardened deferred-tools facade, OAuth AS hardening, and a docs-accuracy pass. Tool surface unchanged (363 curated / 230 read-only / 389 incl. Discovery); 179 tests.

### Fixed — Critical security & logic
- **Cross-account impersonation via `_account`:** the request-scoped account binding (authenticated HTTP deployments) now always wins over a caller-supplied `_account`; passing a *different* alias than the bound one is rejected with `POLICY_DENIED`. `resolveAuthClient` no longer silently falls back to the server's own ADC/service-account credentials for an explicitly named, unstored alias (ADC remains the fallback for the `default` alias only, or when no OAuth accounts are stored at all) — unknown explicit aliases fail closed with `AUTH_REQUIRED`.
- **Cache-key collision:** the response cache key now serialises arguments with recursive key-sorting at every nesting depth (the old `JSON.stringify(args, keyArray)` replacer stripped nested keys, so e.g. `{filter:{query:'A'}}` and `{filter:{query:'B'}}` collided on one cached response). Meta-parameters (`_account`/`_confirm`/`_stream`) are excluded from the key.
- **`google_meta_invoke_tool` guard parity:** the facade now resolves its target and applies the *target's* full semantics — mutating targets are never cached as reads, `invalidateService` + `resources/updated` notifications fire for the target's service, the target's `untrustedContent` tagging and result identity (`service`/`tool`) survive, task handles are created for the target, and `notifyProgress`/`notifyStreamChunk`/`abortSignal` are forwarded. `_confirm`/`_account`/`_stream` are declared on the facade's schema (meta-parameters ride at the facade level); a *nested* `_confirm`/`_account` inside the target arguments is stripped and can no longer bypass the confirmation or account gates. `google_meta_get_tool_schema` documents the meta-parameters per tool.
- **CIMD software-statement trust anchor:** `software_statement` signatures are now verified against a server-configured trusted publisher JWKS (`MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS`, inline JSON) — never the client-supplied `jwks` document, which previously let any caller forge a statement with their own key pair. Without a configured anchor, signed statements are rejected (unsigned metadata documents + PKCE remain the default onboarding path).
- **HTTP startup in OAuth-server-only mode:** the transport guard now accepts `MCP_HTTP_OAUTH_SERVER_ENABLED` (previously only bearer tokens / unauthenticated loopback), so the README's OAuth Quick Start boots instead of throwing.
- **`MCP_DEFERRED_TOOLS` on STDIO:** `startStdioServer` now passes `deferredTools` like the HTTP transport does (the flag was silently ignored on STDIO).

### Fixed — Hardening & operational
- **Docker / reverse-proxy host validation:** the hostname of `MCP_HTTP_PUBLIC_URL` is accepted by Host-header validation, so `HOST=0.0.0.0` deployments behind a public hostname work.
- **OAuth routes fail soft:** the authorization-server route surface is wrapped in error handling — malformed `%`-escapes and unparseable requests map to `400`, oversized bodies to `413` (previously unhandled promise rejections).
- **FileOAuthStateStore fails closed:** an undecryptable state file (wrong master key, corrupt envelope) aborts startup instead of silently continuing with empty state; the envelope version is now checked (matching the token store). Docs now state the file store is **single-instance** (in-process lock) — multi-replica deployments should implement the `OAuthStateStore` interface on a shared backend.
- **Bounded rate limiter:** the fixed-window map is capped at 10k tracked subjects (expired-window sweep + oldest-subject eviction), so distinct-subject floods can no longer grow memory without bound.
- **Deep redaction:** confirmation previews (`CONFIRMATION_REQUIRED` details) redact sensitive keys at *any* nesting depth (`body.accessToken`, `config.apiKey`, ...) with a depth bound.
- **`registerDynamicTool` duplicate guard:** Discovery manifest entries can no longer silently replace a curated tool of the same name (throws, mirroring `registerModule`); `registerApprovedDiscoveryTools` and `google_meta_list_modules` report actually-registered / filtered counts instead of raw manifest and `mod.tools.length` counts.
- **501 is never retryable** (error normalisation, Discovery adapters); the Discovery REST adapter maps upstream statuses onto the error taxonomy (`400→INVALID_ARGUMENT`, `401→AUTH_REQUIRED`, `403→SCOPE_DENIED`, `404→NOT_FOUND`, `429→RATE_LIMITED`) instead of collapsing every non-2xx into `UPSTREAM_ERROR`.
- **Abort-listener leak on retry backoff** removed (listener detached when the sleep timer completes normally).
- **Empty Keep PATCH** rejected with `INVALID_ARGUMENT` when neither `title` nor `text` is supplied.
- **RFC 9728 metadata fixes:** `WWW-Authenticate` emits `resource_metadata="…"` (was the non-spec `resource_metadata_url`); the fabricated `resource_documentation`/`service_documentation` links (missing owner/org segment) are replaced by an optional `MCP_HTTP_DOCUMENTATION_URL` and simply omitted when unset.
- **Timeout/config alignment:** `ExecutionEngine` default timeout is 30 000 ms (matching `MCP_TOOL_TIMEOUT_MS`); the HTTP `server.requestTimeout` scales with the configured tool timeout (was fixed at 30 s, colliding with timeouts up to 600 s); `MCP_READ_CACHE_TTL_MS` ceiling raised to the 30-day Workspace clamp (was 900 000 ms, making the clamp unreachable); the env JSDoc no longer claims the cache is "shared by all clients" (it is account-scoped).
- **Gmail batchModify uses an injectable `fetch` indirection** (testable seam, consistent with the other direct-REST modules).

### Changed — Naming & consistency
- **Split service names unified** so cache invalidation actually spans modules: `cloud_compute`→`compute`, `cloud_gke`→`gke`, `script`→`apps_script` (e.g. a Compute/GKE mutation now invalidates the cached instance/cluster reads of the same service).
- **Discovery manifest fixes:** the Programmable Search entry now uses the real Custom Search JSON API method (`search.cse.list` @ `customsearch/v1`, root `https://customsearch.googleapis.com/` — the previous `cse.siterank` @ `customsearch/v1/cse` does not exist); the six `google_<api>_discovery_*` tool names are normalised to the `google_discovery_<api>_*` convention (`google_discovery_pagespeedonline_run_audit`, `google_discovery_translate_list_languages`, `google_discovery_books_get_volume`, `google_discovery_youtube_search_videos`, `google_discovery_customsearch_query`, `google_discovery_youtube_get_video_categories`).
- **Phantom module ids removed:** `services:books` and `services:translate` never existed as module ids (the tools live inside `services:search`) — dropped from `DEFAULT_ENABLED_MODULES` and `.env.example`.
- **`npm run start:http` is Windows-portable** via `scripts/start-http.mjs` (no POSIX-only inline env syntax); a `.gitignore` now ships with the repo.
- Dead code removed: unused `sha256Hex` export and unused `google.keep` client constructions; the duplicated scrypt/AES-256-GCM/atomic-write logic of the token and AS state stores is extracted into a shared `src/auth/crypto-envelope.ts` (single implementation, per-store AAD domains).

### Docs
- README tool-count arithmetic corrected (389 = 363 curated **+** 26 Discovery); integration-catalogue/requirements updated to 363/67/230; development guide states 179 tests and describes the real Zod usage (inputs validated, outputs normalised into a permissive passthrough envelope); CONTRIBUTING aligns Node to `>=24.0.0` (`.nvmrc` pins 26.15.1) and no longer claims a configured linter (CI runs typecheck/test/build/audit).

## [0.6.0] — 2026-12-20

The **review-response release**: scoped meta-parameter schemas, accurate `idempotentHint`, per-(account, service) cache invalidation, progressive tool discovery, MCP Tasks for long-running operations, `outputSchema` declarations, OAuth authorization-server state persistence, CIMD onboarding, and the Workspace 2027 purge hooks. The curated tool surface grows from 357 to **363 tools across 67 modules** (230 exposed in the default READ_ONLY posture, **389 total registered including the 26 approval-gated Discovery tools**).

### Fixed — P0 audit fixes
- **Scoped meta-parameter schemas:** `_confirm` now only exists on mutating tools (reads never need it) and `_stream` only on the two streaming tools (`google_gemini_generate_stream`, `google_vertex_generate_content_stream`); `_account` stays global with a one-line description. Read-only tools no longer carry confirmation/streaming description tokens on every `tools/list` turn.
- **Calendar resource template bug:** `calendar://calendars/{calendarId}/events/{eventId}` is now a registered template (any calendar addressable as a resource); the old `calendar://events/{eventId}` shorthand is fixed to always resolve to the primary calendar instead of reading a `calendarId` the URI never carried.
- **Scoped cache invalidation:** a successful mutating call now clears only the cached reads of the **same service for the same account** (`ResponseCache.invalidateService`) instead of nuking every cached response for every user and service.
- **`idempotentHint` accuracy:** reads and genuinely idempotent writes (`update_*`, `set_*`, `put`, `move`, `rename`, `archive`, `trash`, `delete`, `cancel`, `rsvp`, ...) are hinted idempotent; `create`/`insert`/`add`/`send`/`upload`/`generate`/`submit`/`start` are not.
- **Streaming after elicitation:** the confirmation-retry execution re-attaches `notifyStreamChunk`, so `_stream: true` tools keep delivering chunks when the call follows an approved confirmation form.
- **Changelog honesty:** the v0.4.0 "server now requests LLM sampling" claim is corrected — sampling was never wired up; only elicitation is.

### Added — Progressive tool discovery (context-window scaling)
- **`google_meta_search_tools`:** keyword search across tool names, services, titles and descriptions returning compact descriptors (no schemas).
- **`google_meta_get_tool_schema`:** the exact JSON Schema input contract of one tool, on demand.
- **`google_meta_invoke_tool`:** executes any registered tool by name through the exact same policy-gated pipeline (the target tool's risk level, scopes, confirmation gates and audit apply; READ_ONLY postures only reach `[read]` targets; confirmation flows through `ctx.confirmed`).
- **`MCP_DEFERRED_TOOLS=true`** exposes only the meta discovery surface over MCP — `tools/list` drops from hundreds of schemas to a handful while the full 363-tool surface stays reachable through the invoke facade.

### Added — MCP Tasks (2026-07-28) for long-running operations
- Vertex batch prediction and supervised tuning job creation tools now return a durable **`task` handle** in their result; **`google_task_get`** polls the underlying Google operation through the standard read-tool pipeline (folding the observed state — and failures — into the task record), **`google_task_list`** lists handles with status filters, and **`google_task_cancel`** maps to the service's cancel tool before marking the handle cancelled.

### Added — MCP `2026-07-28` parity
- **`outputSchema`** is declared on every tool (the normalised result/error envelope: `ok/service/tool/data`, `pagination`, `task`, `cache`), so clients can validate structured responses up front.
- **Cache metadata:** cache hits return `cache: {hit, ttlMs, scope}` in the structured result (`ttlMs` is the effective TTL after the 30-day clamp).
- **Non-deprecated stream channel:** `_stream` chunks are emitted on **both** the legacy `notifications/message` channel (compatibility) and a structured vendor notification **`google/tool_chunk`**.
- **W3C Trace Context (SEP-414):** `traceparent`/`tracestate`/`baggage` HTTP headers are captured per request and correlated into every tool audit log entry.
- **CIMD (Client ID Metadata Documents):** `POST /oauth/client-metadata` onboards clients from a self-asserted metadata document (caller-chosen `client_id`, PKCE public clients), optionally carrying an **RS256/ES256-signed software statement** verified against the supplied `jwks`; RFC 8414 metadata advertises `client_metadata_endpoint`, and RFC 7591 dynamic registration remains available as the deprecated legacy path. DCR-registered client ids cannot be hijacked through CIMD, and statement-bound clients only accept signed updates.

### Added — OAuth AS state persistence & Workspace 2027 compliance
- **`MCP_HTTP_OAUTH_STATE_PATH`** persists authorization-server state (registered clients, pending codes, issued tokens) through a pluggable `OAuthStateStore`; the bundled `FileOAuthStateStore` is AES-256-GCM encrypted under `GOOGLE_MCP_MASTER_KEY` with 0600 perms and atomic writes — OAuth sessions now survive restarts and can be shared across replicas. Implement Redis/Firestore/Secret-Manager backends against the same interface.
- **Workspace 2027 external-agent hooks:** no cached entry can outlive 30 days (`WORKSPACE_DATA_MAX_AGE_MS` clamp); `purgeWorkspace`/`purgeAccount` run on token revocation, client deletion and HTTP shutdown (disconnect).

### Changed
- **Proxy catalogue completeness:** `PROXYABLE_CLOUD_ENDPOINTS` now wires the Agent Registry, AlloyDB, API Keys and Cloud Billing endpoints that were listed but unreachable through `google_proxy_list_servers`/`call_tool`.
- Server version bumped to 0.6.0; server instructions updated for search-first discovery, task handles and the dual stream channel.
- Response cache entries are scoped (`accountId` + `service`) with `purgeAccount`/`purgeWorkspace` support exposed for transports and the OAuth AS.

### Project & Docs
- 23 new tests (169 total): schema scoping, idempotent hints, outputSchema, calendar templates (scoped + primary), scoped invalidation/purges/30-day clamp, search/schema/invoke facade incl. confirmation pass-through and deferred mode, the full LRO task lifecycle (create → poll → complete → cancel, poll failures, non-LRO ignore), cache-hit metadata, dual-channel stream notifications, OAuth AS persistence round-trip (incl. wrong-master-key refusal), CIMD onboarding (unsigned, RS256 + ES256 signed statements, tampered signatures, DCR-hijack rejection) and revocation purge hooks.
- Smoke scripts assert the v0.6.0 surfaces: meta search/schema over STDIO, the `calendar://calendars/...` template, and the new tool set; README, roadmap and this changelog updated (363 curated / 230 read-only / 389 incl. discovery).

## [0.5.0] — 2026-12-20

The **M11** release — streaming tool results, the full OAuth 2.1 authorization-server flow on the HTTP transport, and the remaining deferred API surface. The curated tool surface grows from 335 to **357 tools across 66 modules** (225 exposed in the default READ_ONLY posture, **383 total including the 26 approval-gated Discovery tools**).

### Added — Streaming tool results
- **`_stream: true` chunked tool results:** streaming-capable tools (`google_gemini_generate_stream`, `google_vertex_generate_content_stream`) now deliver each upstream generation chunk **live as it arrives** — as MCP `notifications/message` stream events (`{streamEvent: 'tool_chunk', tool, index, delta, cumulativeChars}`, logger `tool-stream`) that ride the open SSE response on HTTP and JSON-RPC notifications on STDIO — while the aggregated result (with a `stream: {chunksDelivered, characters}` summary) is still returned as the final tool result. Without `_stream` the tools behave exactly as before (aggregation only). The engine's `ExecutionContext` gains a `notifyStreamChunk` reporter, the meta-argument is stripped server-side like `_account`/`_confirm`, and the server instructions document the flag.

### Added — OAuth 2.1 authorization server (HTTP transport)
- **RFC 8414 metadata:** `/.well-known/oauth-authorization-server` (plus the `/mcp` path-aware variant) advertising authorization/token/registration/revocation endpoints, PKCE S256 and the public/confidential client auth methods.
- **RFC 7591 / RFC 7592 dynamic client registration:** `POST /oauth/register` for public (PKCE-only) and confidential (`client_secret_post`/`client_secret_basic`, secret hashed at rest) clients with loopback-redirect support for native MCP clients, plus GET/PUT/DELETE client management under `/oauth/register/{client_id}` guarded by the registration access token.
- **Authorization-code + PKCE flow relayed to Google:** `GET /oauth/authorize` validates the client, exact-match redirect URI, response type, state and S256 code challenge, then redirects to Google's consent page with a server-side opaque pending id (the client's own state is never exposed to Google); the Google callback at `/oauth/callback/google` exchanges the code through the existing OAuthManager (PKCE, tokens persisted in the encrypted store under a per-client alias) and redirects back with a single-use 10-minute authorization code + RFC 9207 `iss`.
- **Token + revocation endpoints:** `POST /oauth/token` serves `authorization_code` (PKCE-verified, replay revokes issued tokens) and `refresh_token` grants; `POST /oauth/revoke` implements RFC 7009. Issued bearer tokens authenticate `/mcp` requests and bind them to the authorized Google account (request-scoped), alongside the static token maps.
- **Config:** `MCP_HTTP_OAUTH_SERVER_ENABLED` (default off, requires OAuth client credentials + master key), `MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS` (default 3600), `MCP_HTTP_OAUTH_GOOGLE_PRESET` (default `everything-ro`) / `MCP_HTTP_OAUTH_GOOGLE_SCOPES` for the relayed Google consent, with a startup check that `GOOGLE_OAUTH_REDIRECT_URI` points at the `/oauth/callback/google` callback. RFC 9728 resource metadata now advertises the built-in authorization server when enabled.

### Added — Google Cloud tools
- **Document AI (5):** processor list/get, processor version inventory, synchronous inline document processing (base64), and batch processing over Cloud Storage (GCS prefix or individual documents, LRO response).
- **Vertex AI jobs (8):** batch prediction job create (model + GCS input/output, optional dedicated resources)/list/get/cancel, and supervised tuning job create (base model + training/validation dataset URIs, epoch count, learning-rate multiplier, adapter size)/list/get/cancel.
- **Cloud Trace (3):** trace queries via the Cloud Trace v1 read API (`traces.list` with filters/time windows/views, `traces.get` for full span trees — the deprecated-but-only query-capable REST surface) and span ingestion through the v2 `traces.batchWrite` API.

### Added — Workspace tools
- **Classroom (6):** coursework create/update (due dates, points, work type), student submission list/get, submission grading (draft/assigned grades with a derived update mask) and submission returning — completing the coursework/submission write paths behind the `classroom.coursework.me` / `classroom.coursework.students` scopes (added to the `workspace-rw` preset; classroom read scopes added to `everything-ro`).

### Added — Prompts & Discovery
- **New prompts (2):** `log-alerting-review` (triage recurring Cloud Logging errors, propose/create log-based metrics + alert policies with confirmation) and `cross-service-audit-digest` (Workspace admin audit activities + Cloud audit logs + IAM changes into one dated digest with anomalies) — 8 prompt recipes total.
- **Discovery manifest expansion pack:** 20 new vetted read-only entries (26 total) verified against live Discovery documents — YouTube (playlists, playlist items, comment threads, channels, subscriptions, activities), Calendar (calendar list, events), Tasks (task lists, tasks), Gmail labels, Drive files, Sheets spreadsheet get, BigQuery datasets, Storage buckets, Compute aggregated instances, Analytics Admin account summaries, Books volume search, Gemini API model list and Civic Information divisions-by-address — mixing API-key and OAuth-scoped read-only execution.

### Fixed / Changed
- Google scope presets extended for the new Classroom write paths; `DEFAULT_ENABLED_MODULES` gains `cloud:documentai`, `cloud:vertex-jobs` and `cloud:trace`.
- The 401 challenge on `/mcp` now distinguishes OAuth-authorization-server deployments from static-token deployments.
- Server version/name bumped to 0.5.0; server instructions document `_stream` and the new prompts.

### Project & Docs
- 46 new tests (146 total): M11 registration matrix + READ_ONLY symmetry, chain-recording `googleapis` assertions for all 22 new handlers, streaming tool results (engine-level chunk ordering + cumulative counts, MCP `notifications/message` delivery over InMemory transport, quiet default without `_stream`), the complete OAuth authorization-server flow (metadata, DCR validation, Google relay with opaque pending ids, full code+PKCE exchange, replay revocation, refresh + revocation, confidential client secrets, RFC 7592 management, TTL expiry, cross-client token binding rejection), prompt rendering and Discovery manifest expansion execution with path substitution.
- Smoke scripts assert the OAuth authorization-server endpoints over HTTP (metadata, DCR, authorize relay, token error handling) and the new tools/prompts over STDIO; tool counts verified (357 curated / 225 read-only / 383 incl. discovery).
- README, integration catalogue, requirements, security architecture, setup, system design and roadmap docs updated for v0.5.0; `.env.example` documents the new OAuth server variables.

## [0.4.0] — 2026-12-20

The MCP-protocol and API-completeness release. The curated tool surface grows from 170 to **335 tools across 63 modules** (219 exposed in the default READ_ONLY posture, 341 total including write-enabled and 6 approval-gated Discovery tools), and the server now speaks the **full MCP protocol surface** — resources, prompts, completions, logging, progress, subscriptions, and elicitation — while the platform gains multi-user HTTP auth, rate limiting, response caching and per-tool allowlists.

### Added — MCP Protocol Features
- **Resources & resource templates:** static meta resources (`google://meta/health`, `google://meta/tools`) plus URI templates for Gmail threads, Drive files, Docs documents, Sheets spreadsheets, Calendar events, Firestore documents, GCS objects and YouTube videos — all read through the existing tool pipeline (policy gates, OAuth scope enforcement, audit, retry). `resources/list`, `resources/templates/list` and `resources/read` are live.
- **Prompts:** six reusable recipes — `triage-inbox`, `summarize-meeting`, `cloud-project-audit`, `workspace-daily-digest`, `drive-file-summary`, `iam-binding-audit` — each composing the tool surface with step-by-step instructions.
- **Completions:** prompt argument autocompletion (`completable()`) for account aliases backed by the encrypted token store, plus resource-template variable completion for Gmail thread ids and Drive file ids.
- **Logging & progress:** MCP logging stream notifications from tool execution (debug on success, warning on failure, respecting the client's `logging/setLevel`), and `notifications/progress` wired end-to-end — the engine emits validation/auth/execution checkpoints whenever the client supplies a `progressToken`.
- **Subscriptions & listChanged:** `resources/subscribe`/`resources/unsubscribe` request handlers track per-session subscriptions; successful mutating tools now emit `notifications/resources/updated` for affected subscribed URIs. Dynamic Discovery tool registration publishes `tools/list_changed` through the modern `subscriptions/listen` change-event bus.
- **Elicitation:** the server requests elicitation when clients support it. Destructive/`external_send` confirmation attempts an **interactive elicitation form** (approve/decline with the tool's redacted arguments) before falling back to the `_confirm: true` flag protocol. *(Sampling was never wired up despite an earlier draft of this entry claiming it — corrected in 0.6.0.)*
- **HTTP OAuth 2.1 resource metadata:** `/.well-known/oauth-protected-resource` (RFC 9728) endpoint; `401` responses carry `WWW-Authenticate` with the metadata URL so OAuth-capable MCP clients can discover the resource.
- **Multi-user HTTP auth:** `MCP_HTTP_BEARER_TOKENS` maps per-user tokens to stored Google account aliases; each request is bound to that alias (tools/resources/prompts all resolve the request-scoped account without `_account`).

### Added — Platform
- `ENABLED_TOOLS` env var: optional per-tool allowlist enforced at both registration and execution (pins a server to an exact tool set on top of `ENABLED_MODULES`).
- Per-client HTTP rate limiting (`MCP_RATE_LIMIT_RPM`, fixed-window per authenticated subject or address, `429` + `Retry-After`).
- Optional in-memory response cache for `[read]` tools (`MCP_READ_CACHE_TTL_MS` / `MCP_READ_CACHE_MAX_ENTRIES`), invalidated wholesale after any successful mutating call.
- **Official remote MCP proxy module** (`developer:proxy`): `google_proxy_list_servers`, `google_proxy_list_tools`, `google_proxy_call_tool` — bridges Google's managed remote MCP servers (Workspace GA product servers + Cloud products: BigQuery, Storage, Run, Compute, Firestore, Bigtable, Cloud SQL, Trace, Error Reporting, AlloyDB, Monitoring, Logging, Maps Tools, Developer Knowledge...), with OAuth or API-key auth per endpoint and request-scoped headers.
- **Discovery engine upgrades:** new `google_meta_inspect_api` tool (resources, methods, paths, OAuth scopes of any Discovery API with on-disk caching); `google_meta_discover_apis` now reports `approvedForExecution` from the actual manifest instead of a hardcoded `false`; `DISCOVERY_CACHE_DIR` is wired in as the cache location; a `discovery` CLI (`list`, `inspect`, `manifest list|validate|add|remove`) manages the approval manifest; 3 more vetted seed entries (YouTube search, video categories, Programmable Search).

### Added — Workspace tools
- **Gmail (9):** filter list/create/delete, vacation responder get/set, send-as aliases, forwarding addresses, batch label modify, batch trash (direct REST batchModify).
- **Drive (8):** permission list/revoke, metadata update (move/rename/star), shared drives, comments list/create, comment replies (with resolve), revision history.
- **Docs (5):** generic `batch_update`, find-and-replace, text formatting, table insertion, page breaks.
- **Sheets (5):** generic `batch_update` (formatting, conditional formatting, protected/named ranges...), add sheet (with header row), delete/rename sheet, A1 range formatting via repeatCell.
- **Slides (5):** generic `batch_update`, create slide (layout choice + title), delete slide, insert text, **speaker notes reading**.
- **Calendar (6):** RSVP to invitations (events.patch with attendee status), ACL listing, calendar create/delete, color palettes, recurring-instance expansion.
- **Tasks (5):** update task, move/reorder (tasks.move), task list create/rename/delete.
- **Chat (5):** create space, update space, edit/delete message, thread replies.
- **People (4):** create/update/delete contact, contact group listing.
- **Forms (2):** generic `batch_update`, response watches.
- **Keep (2):** note update (title/text), archive/unarchive.
- **Meet (2):** transcript record detail, participant detail.
- **Apps Script (4):** `run_function` (script execution with parameters), project creation with initial files, project content update, deployment creation.
- **Groups (4):** create/delete group, add/remove member (Cloud Identity).
- **Admin SDK (7):** Directory users list/get, org units, domain groups; Reports audit activities; customer usage reports.
- **Vault (3):** matters list/get, exports listing.
- **Classroom (4):** courses list/get, course work, announcements.

### Added — Cloud tools
- **BigQuery (5):** dataset create/delete, table create/delete, job get/cancel.
- **Storage (4):** bucket create/delete, object copy, bucket IAM policy read.
- **Logging (4):** sink list/create/delete, log-based metric creation.
- **Monitoring (3):** time-series queries, alert policy create/delete.
- **IAM (2):** project IAM policy get and etag-guarded set.
- **Compute (2):** instance stop/start.
- **Cloud Run (1):** service scaling (concurrency/instance bounds).
- **Scheduler (1):** job triggering. **Cloud Tasks (1):** task enqueue (HTTP target, JSON body, schedule, idempotency key).
- **Cloud Build (1):** build trigger from GCS source with image tags.
- **GKE (2):** node pool listing, node pool resize.
- **Cloud DNS (2):** record change application (additions/deletions), record listing.
- **Vertex AI (2):** streaming generation (SSE aggregated with usage stats), text embeddings (task-type aware).
- **Cloud AI (6):** Vision image annotation (9 feature types), Natural Language sentiment/entity analysis, Speech-to-Text, Text-to-Speech.
- **Ops & data (13):** Error Reporting events/groups, Profiler profiles, AlloyDB clusters/instances, Memorystore instances, VPC networks/subnets/firewalls (with open-ingress flagging)/forwarding rules/Cloud Armor policies, Dataflow jobs, Dataproc clusters, Composer environments.

### Added — Firebase tools
- **Firestore (4):** document update (patch with mask + preconditions), batch write (≤20 ops), aggregation queries (COUNT), index inventory.
- **Rules (3):** ruleset source get/create, release to cloud.firestore/firebase.storage/firebase.database.
- **Hosting (1):** channel listing.
- **FCM (1):** multicast send to ≤50 tokens with per-token results.
- **Management (1):** GCP project linking (addFirebase).

### Added — AI / media / maps / analytics tools
- **Gemini (5):** server-streamed generation (SSE aggregated), token counting, Files API list/get, image generation (image-capable models).
- **YouTube (4):** playlist create, add video to playlist, comment posting, playlist item removal.
- **Maps (4):** Street View panorama metadata, Weather API current conditions, Air Quality, Pollen forecast.
- **Translate (4):** v3 glossary create/list/get/delete.
- **GA4 (3):** Data API run_report (dimensions/metrics/dimension filter), Admin accounts/properties inventory.
- **Search Console (2):** sites list, search analytics query.

### Fixed / Changed
- `google_meta_discover_apis` now reports real manifest-driven approval state (was hardcoded `false`).
- `DISCOVERY_CACHE_DIR` is now actually read/written (Discovery document caching, 24 h TTL, 0600 perms).
- The proxyable official MCP endpoints are now reachable through the generic proxy module instead of only being catalogued.
- `listChanged`/resource-updated notifications emitted for dynamic discovery registration and post-mutation resources.
- `getPrompt` wire arguments coerced to MCP string args (numeric prompt arguments now accept numeric strings).
- Tool execution emits request-scoped progress even through HTTP stateless serving.
- Server version/name bumped to 0.4.0; server instructions updated for prompts/resources/elicitation.

### Project & Docs
- 43 new tests (100 total): full v0.4.0 registration matrix, READ_ONLY symmetry, protocol surface over InMemory transport (capabilities, resources/templates, prompts, completions, subscriptions, confirmation gates), engine progress wiring, multi-user token parsing, rate limiter, response cache TTL/expiry, ENABLED_TOOLS allowlist, discovery inspection + manifest approval + cache persistence, and chain-recording googleapis assertions for 25+ new handlers.
- Smoke scripts assert the new protocol surfaces (capabilities/resources/prompts) and 30+ new tools over both STDIO and HTTP, including resource-metadata and multi-user token flows.
- README, integration catalogue, requirements, architecture, system design, security architecture, setup, deployment, development, roadmap and discovery design docs rewritten for v0.4.0; `.env.example` and `ENABLED_MODULES` defaults updated.

## [0.3.0] — 2026-12-20

The headline release: **full Google Workspace, Google Cloud Platform, and Firebase integration.** The curated tool surface grows from 115 to **170 tools across 47 modules** (134 exposed in the default READ_ONLY posture, 173 total with write-enabled plus approval-gated Discovery tools), and every new module rides the same registry / policy / audit / retry pipeline as the existing ones.

### Added — Firebase (new integration family, 9 modules)
- `firebase:management` — Firebase Management API (v1beta1): `google_firebase_list_projects`, `google_firebase_list_apps` (searchApps), `google_firebase_get_admin_sdk_config`.
- `firebase:firestore` — Firestore v1 with a Firebase-first surface: `list_collections` (listCollectionIds), `list_documents`, `get_document`, `run_query` (structured queries with field filters/ordering/limit), `create_document` (typed field wrapping), `delete_document`.
- `firebase:database` — Realtime Database: `list_instances` (Firebasedatabase v1beta) plus REST data access over OAuth bearer tokens — `get_data`, `set_data` (4 MB cap) and `delete_data`, all with path-traversal guards (no `.`/`..` segments).
- `firebase:auth` — Identity Toolkit v2 admin surface, PII-free by design: `get_config` (project auth configuration), `list_tenants` (multi-tenant projects).
- `firebase:remoteconfig` — Remote Config v1 via direct REST (googleapis has no client): `get_template` (with ETag) and `update_template` (ETag-conditional publish).
- `firebase:messaging` — FCM v1 `google_firebase_send_message` (token/topic/condition targeting, notification + data payload), confirmation-gated as `external_send` with exactly-one-target validation.
- `firebase:hosting` — Hosting sites (`projects.sites.list`) and releases (`sites.releases.list`).
- `firebase:rules` — Security Rules rulesets and releases inventory.
- `firebase:appdistribution` — App Distribution releases for a registered app.
- New OAuth presets `firebase-read` and `firebase-admin`; Firebase scopes added to `everything-ro`.
- Firebase Dynamic Links is deliberately **not** integrated (service shut down 2025-08-25; API endpoints dead).

### Added — Workspace (4 new services)
- `workspace:keep` — Google Keep API v1: `list_notes`, `get_note`, `create_note`, `delete_note`.
- `workspace:meet` — Meet API v2 (read-only): `get_space`, `list_conference_records`, `get_conference_record`, `list_participants`, `list_transcripts` (scope `meetings.space.readonly`; no space-mutating tools).
- `workspace:script` — Apps Script API v1: `list_processes`, `get_project`, `get_project_content`, `list_deployments`.
- `workspace:groups` — Google Groups via Cloud Identity v1: `list_groups` (customers/… parent), `list_memberships`.
- `workspace-read` / `workspace-rw` presets extended with Keep, Meet, Apps Script and Cloud Identity group scopes.

### Added — Google Cloud Platform (11 new modules)
- `cloud:functions` — Cloud Functions v2 list/get.
- `cloud:scheduler` — Cloud Scheduler jobs list/get.
- `cloud:tasks` — Cloud Tasks queue inventory.
- `cloud:kms` — key rings and crypto keys listing (metadata only, never key material).
- `cloud:gke` — GKE clusters (aggregated `locations/-` listing) and cluster detail.
- `cloud:artifactregistry` — repository inventory.
- `cloud:build` — Cloud Build runs with filters.
- `cloud:dns` — managed zones (DNS v2 API).
- `cloud:spanner` — instance inventory.
- `cloud:bigtable` — instance inventory.
- `cloud:vertex` — Vertex AI: `google_vertex_generate_content` (Gemini on `publishers/google/models`, system instruction, temperature, token caps) and `google_vertex_list_endpoints`.

### Added — Platform / Workflows
- New `workflow:cloud` module with `google_cloud_project_inventory` — a 9-service project sweep (project info, enabled APIs, billing, Storage, BigQuery, Cloud Run, GKE, Spanner, Bigtable) with structured partial-failure reporting, mirroring the Workspace workflow semantics.
- `runSteps` workflow helper exported for reuse across workflow modules.

### Added — Project & Docs
- 27 new tests (57 total) covering: full registration matrix for all new modules, READ_ONLY hide/show symmetry, chain-recording `googleapis` proxy assertions for every new handler (params, parents, request bodies), Remote Config + Realtime Database direct-REST assertions with mocked fetch and bearer tokens, FCM confirmation gate and exactly-one-target validation, RTDB path-traversal rejection, and the cloud inventory workflow partial-failure contract.
- Smoke scripts extended to assert the new Keep / Meet / Apps Script / GKE / Vertex / Firebase / Remote Config / FCM / inventory tools.
- README, integration catalogue, requirements, architecture, system design, security architecture, setup, development, deployment and roadmap docs rewritten and polished for the v0.3.0 coverage matrix; `.env.example` and `ENABLED_MODULES` defaults updated.

### Fixed
- `googleapis` call-signature corrections discovered during expansion (Meet `spaces.list` does not exist in Meet API v2 — dropped in favour of conference-record tools; Firebase Management `projects.list` returns `results`, not `firebaseProjects`; Firestore document creation is `documents.createDocument`; Keep note creation wraps content in `body.text.text`; Artifact Distribution app ids allow `:` in their resource names).
- Tool title typo (`  List Cloud Scheduler Jobs`).

## [0.2.0] — 2026-12-20

### Fixed
- CI workflow `branches:` typo (`ain]` → `[main]`).
- `engines.node` relaxed to `>=24.0.0`: CVE-2026-143945 (V8 `JSON.parse` use-after-free) only affects Node 26.0.0–26.15.0, so Node 24 LTS is safe; 26.15.1 remains the recommended version (`.nvmrc` unchanged).
- Added the missing MIT `LICENSE` file.
- Implemented the previously dead `GOOGLE_CLOUD_PROJECT` / `GOOGLE_APPLICATION_CREDENTIALS` config: the execution engine now falls back to Application Default Credentials (service account / workload identity) when no OAuth account is stored for the alias — enabling headless Cloud tooling.
- Firestore `documents.list` call signature corrected (`parent` + `collectionId`).
- Gmail attachment tool no longer reads non-existent fields on the attachment body schema; filename passes through as an optional parameter.
- Null-vs-undefined strictness fixes across Gmail/Docs/Sheets result mapping.

### Added — Workspace
- Gmail: `read_message_body` (decoded text), `list_threads`, `get_thread`, `list_labels`, `get_attachment`, `reply_to_message`, `create_draft`, `modify_labels`, `trash_message`.
- Drive: `get_file`, `download_file` (Docs export to text/CSV, 8 MB cap), `upload_file`, `create_folder`, `copy_file`, `share_file` (confirmation-gated).
- Docs: `read_text` (plain-text + tables extraction), `insert_text` (indexed insert or append).
- Sheets: `get_spreadsheet` (metadata), `create_spreadsheet`, `append_rows`, `clear_range`.
- Calendar: `get_event`, `list_calendars`, `update_event`, `delete_event`, `freebusy`, Meet conferencing on create.
- Tasks: `complete_task`, `delete_task`.
- Chat: `list_members`, `send_message` (confirmation-gated).
- People: `list_connections`, `get_profile`.
- Forms: `get_form`, `list_responses` (new module `workspace:forms`).

### Added — Cloud
- Storage: `get_object_metadata`, `download_object` (4 MB cap), `upload_object`, `delete_object`.
- BigQuery: `list_tables`, `get_table`, `insert_rows` (streaming insertAll).
- New `cloud:platform` module (cloud-platform scopes): projects.get, Pub/Sub topics/subscriptions/publish, Cloud Run list/get service, Compute list instances (zonal + aggregated), IAM service accounts, Secret Manager list (metadata only), Firestore documents, Monitoring alert policies, Cloud SQL instances, project billing info, enabled APIs listing, billing SKUs.

### Added — AI & Services (API-key based)
- New `ai:gemini` module on the Gemini API Interactions endpoint (`POST /v1beta/interactions`): `google_gemini_generate` (system instruction, temperature, JSON response schema), `google_gemini_list_models`, `google_gemini_embed`.
- New `services:search` module: `google_translate_text`, `google_translate_list_languages`, `google_customsearch_web_search` (Programmable Search Engine), `google_books_search`, `google_books_get_volume`.

### Added — Maps & Media
- Maps: Routes API `get_directions` and `distance_matrix` (v2, field-mask based), `nearby_search`, `place_details`, `reverse_geocode`, `timezone`, `elevation`, `validate_address`.
- YouTube: `get_videos`, `get_channels`, `list_playlist_items`, `list_comments`, `list_subscriptions`.

### Added — Platform / MCP
- Every tool result now carries `structuredContent` alongside the JSON text content.
- Server `instructions` populated for `initialize` (risk levels, `_account`/`_confirm` protocol, untrusted content note).
- New `google_meta_list_tools` meta tool (service filter, risk levels, scopes).
- `MCP_TOOL_TIMEOUT_MS` env knob (default 30 s) wired into the execution engine.
- STDIO transport now registers approved Discovery tools like HTTP does.
- `GOOGLE_GEMINI_API_KEY`, `GOOGLE_CSE_CX`, `GOOGLE_CSE_KEY` env config.
- Expanded OAuth scope presets: `gcp-read`, `gcp-platform-read`, `everything-ro` and an enriched `workspace-rw`/`workspace-read` set (Slides, Tasks, Chat, People, Forms).
- Verified and expanded the official Google remote MCP endpoint catalogue (Workspace GA servers, 30+ Cloud products, Maps tools, Developer Knowledge) with sources cited.
- Developer Knowledge proxy now exposes all three upstream tools: `search_documents`, `get_documents`, `answer_query`.
- New workflow: `google_workspace_daily_digest` (calendar today + unread mail + tasks + Drive changed today).

### Added — Project
- 15 new tests (30 total): expanded registration matrix, READ_ONLY hide/show symmetry, Gemini/Translate/Books/Maps mocked HTTP assertions, ADC fail-closed behaviour, daily-digest partial failure semantics, token store regression.
- `examples/` client configuration snippets for Claude Desktop, VS Code and Cursor.
- `CHANGELOG.md`, `LICENSE`, refreshed README (coverage matrix), `.env.example`, integration catalogue and setup docs.
- Discovery approval manifest seeded with three vetted public APIs (PageSpeed Insights, Translate languages, Books volumes) as templates for further expansion.

## [0.1.0] — initial snapshot
- Core platform: registry, policy engine, execution engine with retry/timeout, OAuth + PKCE manager, AES-256-GCM token store, STDIO + Streamable HTTP transports, discovery engine, 30 curated tools, 15 tests.
