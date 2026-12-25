# npm Publishing & Release Guide (v1.0.0+)

## Package & binary names

- **npm package name:** `unified-google-mcp` (verified unclaimed on `registry.npmjs.org`; `google-mcp` was already taken).
- **CLI binaries (`package.json` `bin`):**
  - `unified-google-mcp` → `dist/index.js` (primary; matches package name for `npx unified-google-mcp`)
  - `google-ecosystem-mcp` → `dist/index.js` (kept for backwards compatibility with earlier docs)

The bin entrypoint starts with `#!/usr/bin/env node` and supports:
- `unified-google-mcp --version` / `-v`
- `unified-google-mcp --help` / `-h` / `help`
- `unified-google-mcp auth ...` and `unified-google-mcp discovery ...`
- default STDIO server (or Streamable HTTP when `MCP_TRANSPORT=http`)

## What `npm pack` ships

`package.json` `files` allowlist: `dist`, `scripts/start-http.mjs`, `config`, `docs` (excluding `docs/review`), `examples`, `README.md`, `LICENSE`, `CHANGELOG.md`.
`prepack` runs `npm run build`, and `publishConfig` sets `access: "public"` and `provenance: true`.

When installed globally or via `npx` (outside a repository checkout), `loadApprovedManifest` automatically falls back from `./config/discovery-approved.json` to the manifest bundled inside the installed package (`bundledManifestPath()`).

## Automated release pipeline

`.github/workflows/release.yml` runs on pushing a tag `vX.Y.Z` (or via manual dispatch with `tag: vX.Y.Z` matching `package.json`):

1. **verify-and-pack:** `npm ci`, typecheck (src + tests), lint, `test:coverage`, build, docs drift check, `npm audit`, STDIO/HTTP smoke, tag/version parity check, and `scripts/verify-package.mjs`.
   - `verify-package.mjs` runs a real `npm pack`, inspects every path in the tarball, installs the tarball into an isolated temp npm prefix, executes the installed bin `--version` / `--help`, and verifies the bundled manifest loads from a foreign cwd.
2. **github-release:** creates (or updates) the GitHub Release `vX.Y.Z` with notes extracted from the matching `CHANGELOG.md` section and attaches `unified-google-mcp-X.Y.Z.tgz`.
3. **npm-publish:** publishes the verified tarball to npm with `--access public --provenance` **only if** the repository secret `NPM_TOKEN` is configured. Otherwise this step prints a notice and skips cleanly while the GitHub Release and tarball are still published.

## One-time npm account setup (manual step required by the maintainer)

npm registry publishing cannot be completed by GitHub Actions alone until npm credentials are configured. Choose one:

### Option A — Repository secret `NPM_TOKEN` (works immediately with `release.yml`)
1. Log in on <https://www.npmjs.com> and create an **Automation** access token (Account Settings → Access Tokens → Generate New Token → type: Automation).
2. In GitHub, open `https://github.com/20Youssef10/unified-google-mcp/settings/secrets/actions/new` and add secret named `NPM_TOKEN` with that token value.
3. Push tag `v1.0.0` (or rerun the `Release` workflow via `workflow_dispatch` with `tag: v1.0.0`). `npm-publish` will then publish automatically.

### Option B — npm Trusted Publishing (OIDC, no long-lived token)
1. On npmjs.com create the package `unified-google-mcp` (or link it on first publish from npm settings) and under **Package Settings → Publishing Access** add a GitHub Actions trusted publisher:
   - Organization/user: `20Youssef10`
   - Repository: `unified-google-mcp`
   - Workflow filename: `release.yml`
2. In `.github/workflows/release.yml`, remove the `HAS_NPM_TOKEN` step condition so `npm publish --provenance` uses OIDC (`id-token: write` is already granted).

## Local / pre-release verification commands

```bash
npm ci
npm run typecheck && npm run typecheck:test && npm run lint
npm run test:coverage
npm run build
node scripts/verify-package.mjs
node scripts/expand-discovery-manifest.mjs   # dry-run manifest expansion (idempotent)
node scripts/check-discovery-drift.mjs      # live upstream contract drift check
```

For live cloud verification with gcloud ADC/user credentials, construct an `ExecutionEngine` with a token-backed `OAuth2Client` (`gcloud auth print-access-token`) and connect a real `@modelcontextprotocol/client` over `InMemoryTransport` to `buildMcpServer(shared)`. The v1.0.0 E2E run against GCP project `gog-workspace-mcp` passed 9/9 checks (live BigQuery datasets, Storage buckets, Cloud Quotas, confirmation gate, `READ_ONLY` blocks, OAuth scope denial mapping, and bundled manifest fallback).
