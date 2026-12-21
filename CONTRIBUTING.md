# Contributing

Thank you for contributing to the Unified Google Ecosystem MCP Server.

## Standards
1. **Runtime:** Node.js `>=24.0.0` (`.nvmrc` pins the development version `26.15.1`).
2. **TypeScript:** Strict mode; zero `any` in public interfaces; include `"types": ["node"]` in `tsconfig.json`.
3. **Zero frameworks:** Keep HTTP transport on `node:http` + `@modelcontextprotocol/node`. Justify every new dependency.
4. **Security & secrets:** Never commit API keys, OAuth secrets, refresh tokens, or real user data. Run `npm audit` when updating dependencies.
5. **Testing:** Every new integration module requires unit tests, Zod schema validation tests, mocked API error tests, and permission/confirmation tests. Never claim live API verification when only mocks were run.

## Workflow
1. Check `docs/implementation-roadmap.md` and `docs/integration-catalog.md` before starting a module.
2. Add or update documentation alongside code changes.
3. Run type checking and tests before opening a pull request (no linter is configured in this repo — CI runs `typecheck`, `test`, `build`, and a production-dependency `npm audit`).

## Adding integrations
Follow the module recipe in `docs/development.md`: module file → registration in `create-server.ts` → `DEFAULT_ENABLED_MODULES` → scopes/presets → tests (chain-recording `googleapis` proxy or mocked fetch for direct REST) → catalogue + changelog entries. Read-only inventory tools are the default posture; writes need justification against the confirmation-gate policy. Never integrate retired services (e.g., Firebase Dynamic Links, shut down 2025-08-25) — check service lifecycle before adding an API.
