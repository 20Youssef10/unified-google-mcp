# Development Guide

## Conventions
- Strict TypeScript (`7.1.2`), ES modules (`"type": "module"`), explicit `.js` import extensions for Node ESM resolution.
- Explicit `"types": ["node"]` in `tsconfig.json` (required for TypeScript >=6.0).
- Zero web frameworks: HTTP server uses `node:http` + `@modelcontextprotocol/node`.
- Validate all external inputs and tool outputs with **Zod v4**.
- Never write logs to `stdout` when running in `stdio` mode—Pino must target `stderr`.

## Planned Scripts (Added in M1)
- `npm run build` — compile TypeScript to `dist/`
- `npm run typecheck` — `tsc --noEmit`
- `npm run test` — run Vitest test suite
- `npm run lint` — lint source and tests
- `npm run dev:stdio` / `npm run dev:http` — local development runners

## Testing Strategy
- **Mocked by default:** Unit, schema, security, policy, and Google API integration tests run offline with mocked responses.
- **Live smoke tests:** Opt-in only using local credentials; never run in public CI.
