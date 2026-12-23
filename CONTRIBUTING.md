# Contributing

Thank you for contributing to the Unified Google Ecosystem MCP Server.

## Standards

1. **Runtime:** Node.js `>=24.0.0` (`.nvmrc` pins the CI version `26.15.1`).
2. **TypeScript:** Strict mode (`tsconfig.json`), zero `any` in public interfaces;
   test files are type-checked by `tsconfig.test.json`.
3. **Zero frameworks:** Keep HTTP transport on `node:http` + `@modelcontextprotocol/node`.
   Justify every new dependency.
4. **Security & secrets:** Never commit API keys, OAuth secrets, refresh tokens, or real
   user data. Run `npm audit` when updating dependencies.
5. **Testing:** Every new integration module requires unit tests with chain assertions
   (URL/method/body), Zod schema validation, mocked API error tests, and
   permission/confirmation tests. Never claim live API verification when only mocks were run.
6. **Community:** Follow [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Report security
   issues privately via [`SECURITY.md`](SECURITY.md).

## Workflow

1. Check `docs/implementation-roadmap.md` and `docs/integration-catalog.md` before starting a module.
2. Add or update documentation alongside code changes (README, catalog, setup, CHANGELOG).
3. Run all gates before opening a pull request:

   ```bash
   npm run typecheck        # src/
   npm run typecheck:test   # test/
   npm run lint             # oxlint
   npm test                 # vitest
   npm run build            # tsc -p tsconfig.json
   npm ci --dry-run         # lockfile sync
   node scripts/smoke-stdio.mjs
   node scripts/smoke-http.mjs
   ```

   CI runs `typecheck`, `typecheck:test`, `lint`, `test`, `build`, production-dependency
   `npm audit`, and both asserting smoke scripts on every push and pull request.

## Adding integrations

Follow the module recipe in `docs/development.md`: module file → registration in
`create-server.ts` → `DEFAULT_ENABLED_MODULES` in `src/config/env.ts` → scopes/presets in
`src/auth/types.ts` → tests (chain-recording `googleapis` proxy or mocked fetch for direct REST)
→ catalogue + changelog entries. Read-only inventory tools are the default posture; writes need
justification against the confirmation-gate policy. Never integrate retired services (e.g.,
Firebase Dynamic Links, shut down 2025-08-25) — check service lifecycle before adding an API.

## Releases

Version is the single source of truth in `package.json` (read by `src/version.ts`), mirrored in
`package-lock.json`. Update `CHANGELOG.md` with a dated version section and conventional commit
messages (`feat:`, `fix:`, `docs:`, `chore:`, `security:`).
