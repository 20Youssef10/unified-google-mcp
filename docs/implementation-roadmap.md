# Implementation Roadmap

Milestones are sequential where dependencies exist and carry explicit acceptance criteria and complexity estimates (no speculative calendar dates). Status: **M1–M9 delivered** (v0.3.0).

## M1 — Project Foundation (`Complexity: Low`)
- **Objectives:** Initialise Node.js `>=26.15.1`, strict TypeScript `7.1.2`, linting/formatting, Zod config loader, Pino redacted logger, and Vitest `5.1.2`.
- **Tasks:** Create `package.json`, `tsconfig.json` (with `"types": ["node"]`), `vitest.config.ts`, `src/config/`, `src/logging/`, basic unit tests.
- **Dependencies:** Node.js `26.15.1` LTS installed; Stage 5 approval.
- **Expected files:** `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/config/env.ts`, `src/logging/logger.ts`.
- **Acceptance criteria:** `npm run typecheck`, `npm run lint`, `npm test` pass cleanly; logger redacts token/secret fields in tests.
- **Risks:** TypeScript 7 ecosystem plugin compatibility (mitigate by checking eslint/tsx versions on install).

## M2 — Core MCP Engine (`Complexity: Medium`)
- **Objectives:** Build MCP SDK v2 server lifecycle, dual transports (`stdio` + zero-framework `node:http` Streamable HTTP), Unified Tool Registry, and Execution Engine.
- **Tasks:** Implement `src/registry/`, `src/engine/`, `src/security/policy.ts`, `src/transport/stdio.ts`, `src/transport/http.ts`, `src/server/create-server.ts`, plus a built-in `google_meta_health` tool.
- **Dependencies:** M1.
- **Acceptance criteria:** End-to-end MCP client (`@modelcontextprotocol/client@2.6.0`) connects over both STDIO and Streamable HTTP (`createMcpHandler`), lists tools, executes health check, handles invalid Zod args, retries `429`/`5xx`, and enforces confirmation guard.
- **Testing:** Protocol round-trip tests, registry tier/readOnly filtering, retry/backoff & timeout tests, HTTP size-limit & origin checks.

## M3 — Authentication & Identity (`Complexity: High`)
- **Objectives:** Multi-account OAuth 2.0 + PKCE manager, AES-256-GCM file-backed `TokenStore`, single-flight refresh, `CredentialProvider` (OAuth + Service Account / ADC), and CLI auth commands.
- **Tasks:** Implement `src/auth/`, `src/cli/auth.ts`, scope preset definitions (flagging restricted scopes).
- **Dependencies:** M1, M2.
- **Acceptance criteria:** Mocked OAuth PKCE exchange, encrypted round-trip persistence with `0600` perms, concurrent refresh triggers only one token call, `invalid_grant` maps cleanly to `AUTH_REQUIRED`.
- **Risks:** Token file corruption on crash (mitigate with atomic temp-file write + rename).

## M4 — Google Workspace Integrations (`Complexity: High`)
- **Objectives:** Deliver modular core Workspace integrations (Gmail, Drive, Docs, Sheets, Calendar) followed by extended services (Slides, Tasks, Chat, People).
- **Tasks:** Build `src/integrations/workspace/*`, plus optional official MCP proxy hook in `src/integrations/mcp-proxy/`.
- **Dependencies:** M2, M3.
- **Acceptance criteria:** Core tools registered with strict Zod schemas, `readOnly` disables mutating ops, `external_send`/`destructive` tools enforce confirmation gate, mocked Google API integration tests pass.
- **Testing:** Unit + mocked API tests covering pagination, empty results, `403` scope denied, and prompt-injection field wrapping.

## M5 — Dynamic API Discovery Engine (`Complexity: Medium`)
- **Objectives:** Fetch, parse, validate, and approval-gate Google API Discovery Service `v1` documents.
- **Tasks:** Implement `src/discovery/` (`fetcher`, `parser`, `schema-builder`, `approval-store`, `rest-adapter`) and read-only meta tools (`google_meta_discover_apis`, `google_meta_inspect_api`).
- **Dependencies:** M2, M3.
- **Acceptance criteria:** Unapproved APIs never appear in `tools/list`; SSRF/path-traversal attempts rejected; approved manifest entry executes cleanly via mocked HTTP.

## M6 — Additional Google Services (`Complexity: Medium–High`)
- **Objectives:** Integrate Google Cloud (official MCP proxy for BigQuery, Cloud Storage, Cloud Run, Logging/Monitoring), Maps Platform, YouTube Data API v3 (direct REST), and Developer Knowledge MCP.
- **Tasks:** Implement `src/integrations/cloud/`, `src/integrations/maps/`, `src/integrations/media/youtube/`, `src/integrations/developer/`.
- **Dependencies:** M2, M3, M4 patterns stabilised.
- **Acceptance criteria:** Each module passes standalone contract, auth-mode (IAM/API key/OAuth), and mocked error-handling tests; Secret Manager disabled by default.

## M7 — Cross-Service Workflow Engine (`Complexity: Medium`)
- **Objectives:** Composable multi-service workflows (e.g., `google_workspace_prepare_project_report`, meeting briefs from Gmail + Calendar, Docs generation from Sheets).
- **Tasks:** Implement `src/workflows/` runner with per-step permission checks, explicit partial-failure summaries, and execution state tracking.
- **Dependencies:** M4 (and M6 for Cloud/Maps workflows).
- **Acceptance criteria:** Partial failure returns completed steps plus structured failed-step details; no workflow bypasses per-tool risk/confirmation policies.

## M8 — Production Readiness (`Complexity: Medium`)
- **Status:** Delivered in v0.2.0.
- **Objectives:** Security audit, container hardening, documentation completion, release verification.
- **Tasks:** Audit dependencies (`npm audit`), verify Docker build on `node:26.15.1-alpine`, run full CI suite, finalise live-test checklist distinguishing mocked vs. live-verified integrations.
- **Dependencies:** M1–M7.
- **Completion conditions:** All tests, typecheck, and lint green; container health check passes; final status report accurately categorises implemented vs. mocked vs. planned features.

## M9 — Full Workspace / Cloud / Firebase Expansion (`Complexity: High`) — **v0.3.0, delivered**
- **Objectives:** Complete the three headline families: every major Google Workspace service, the broader Google Cloud Platform surface, and the full Firebase admin suite.
- **Delivered:**
  - Workspace: Keep (v1), Meet (v2, read-only), Apps Script (v1), Google Groups (Cloud Identity v1).
  - Cloud: Functions (v2), Scheduler (v1), Tasks (v2 queues), KMS (v1, metadata only), GKE (v1), Artifact Registry (v1), Cloud Build (v1), Cloud DNS (v2), Spanner (v1), Bigtable (v2), Vertex AI (v1 incl. Gemini `generateContent` on publisher models).
  - Firebase: Management (v1beta1), Firestore (v1 queries + document CRUD), Realtime Database (v1beta instances + REST data access), Authentication admin (Identity Toolkit v2, PII-free), Remote Config (direct REST v1, ETag-conditional), Cloud Messaging (FCM v1, confirmation-gated), Hosting (v1beta1), Rules (v1), App Distribution (v1).
  - Workflows: `google_cloud_project_inventory` (9-service sweep with partial-failure reporting).
  - Auth: `firebase-read` / `firebase-admin` presets; Workspace presets extended; Firebase scopes in `everything-ro`.
- **Acceptance criteria (met):** 57 tests green incl. 27 new (registration matrix, chain-recording `googleapis` assertions per handler, direct-REST Remote Config / RTDB mocks with bearer tokens, FCM confirmation gate, RTDB path-traversal rejection, cloud inventory workflow contract); smoke scripts assert the new tools; typecheck clean; tool counts verified (170 curated / 134 read-only / 137 incl. discovery tools).
- **Follow-ups (M10 candidates):** Firestore aggregation queries (`runAggregationQuery`), Vertex AI streaming, GKE node-pool details, Firebase Rules `getRuleset` source payloads, Discovery manifest expansion beyond the three seed entries.
