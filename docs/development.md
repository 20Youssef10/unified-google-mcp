# Development Guide

## Conventions
- Strict TypeScript (`7.1.2`), ES modules (`"type": "module"`), explicit `.js` import extensions for Node ESM resolution.
- Explicit `"types": ["node"]` in `tsconfig.json` (required for TypeScript >=6.0).
- Zero web frameworks: HTTP server uses `node:http` + `@modelcontextprotocol/node`.
- Validate all external inputs with **Zod v4** (tool `inputSchema`s are parsed before execution); tool *outputs* are normalised into the shared result envelope and declared with a permissive passthrough `outputSchema` rather than validated field-by-field.
- Never write logs to `stdout` when running in `stdio` mode—Pino must target `stderr`.
- Every tool: a Zod `inputSchema`, explicit `requiredScopes`, an honest `riskLevel` (`read` / `write` / `destructive` / `external_send`), a `tier`, and a handler that resolves credentials via `ctx.getAuthClient` and passes `ctx.abortSignal` into every upstream call.

## Scripts
- `npm run build` — compile TypeScript to `dist/`
- `npm run typecheck` — `tsc -p tsconfig.json --noEmit` (src)
- `npm run typecheck:test` — `tsc -p tsconfig.test.json --noEmit` (tests)
- `npm run lint` — `oxlint` (zero errors)
- `npm run test` / `npm run test:watch` — Vitest suite (424 tests across 29 files: protocol, policy, registry, transports, streaming tool results, the OAuth 2.1 authorization-server flow incl. refresh rotation and CIMD protections, the deferred-tools facade with cache/invalidation semantics, Keep empty-PATCH rejection, request-scoped account binding, per-module handler assertions via a chain-recording `googleapis` proxy, mocked-fetch direct-REST tests, and dedicated security-regression suites covering SSRF allowlists, task isolation, scope implications, OAuth hardening, the 2026-12-24 audit remediations, the v1.0.3 audit fixes, and v1.1.0 deferred-roadmap/onboarding coverage)
- `npm run test:coverage` — Vitest with v8 coverage and enforced thresholds (lines/functions/statements 30%, branches 20%)
- `npm run bench:build` — measures the per-request `buildMcpServer` cost after hoisting
- `node scripts/check-docs.mjs` — documentation drift guard (derived tool/module counts, `.env.example` parity, CHANGELOG)
- `npm run auth` — account login/list/revoke/presets CLI
- `npm run discovery -- …` — Discovery CLI (list/inspect APIs, manage the approval manifest)
- `npm start` / `npm run start:stdio` / `npm run start:http` — run the built server
- `node scripts/smoke-stdio.mjs` / `node scripts/smoke-http.mjs` — end-to-end smoke against `dist/`
- `node scripts/count-modes.mjs` — tool counts for READ_ONLY=true / false

## Adding a module (the recipe)
0. Decide whether the capability belongs to an existing module (extend it with an `-extra` module id) or a new family — check `docs/integration-catalog.md` for existing coverage first.
1. Create `src/integrations/<family>/<service>.ts` exporting an `IntegrationModule` (see `firebase/rules.ts` for a minimal example, `firebase/firestore.ts` for a larger one).
2. Register it in `src/server/create-server.ts` and add its id to `DEFAULT_ENABLED_MODULES` in `src/config/env.ts` (and `.env.example`).
3. Declare scopes as constants at the top of the file; add presets in `src/auth/types.ts` when a new service family arrives.
4. Prefer read-only inventory tools; any `write` / `destructive` / `external_send` tool must justify itself against the confirmation-gate policy.
5. Add tests to `test/v040-modules.test.ts` (or a sibling file) using the chain-recording `googleapis` proxy pattern, plus registration assertions; include InMemoryTransport protocol tests when a protocol capability changes.
6. Update `docs/integration-catalog.md`, `CHANGELOG.md`, and the README coverage table.

## Testing Strategy
- **Mocked by default:** Unit, schema, security, policy, and Google API integration tests run offline with mocked responses — `googleapis` is replaced by a Proxy that records every client/method/params chain, and direct-REST modules (Remote Config, Realtime Database, Gmail batchModify, Keep updates, Gemini/Maps fetch paths) are tested with `vi.stubGlobal('fetch', …)`. Protocol behaviour (resources, prompts, completions, subscriptions, confirmation gates) is tested against the real SDK server over `InMemoryTransport`.
- **Asserting smoke scripts:** `node scripts/smoke-stdio.mjs` and `node scripts/smoke-http.mjs` run in CI against the built server with no live credentials.
