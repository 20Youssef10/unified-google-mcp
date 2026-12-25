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
3. **npm-publish:** publishes the verified tarball to npm with `--access public --provenance` using **npm Trusted Publishing (OIDC)** via `id-token: write`. No long-lived `NPM_TOKEN` secret is required.

## npm Trusted Publishing (OIDC) — active configuration

Enabled with the npm CLI (`npm trust github`):
```bash
npm trust github unified-google-mcp \
  --file release.yml \
  --repo 20Youssef10/unified-google-mcp \
  --allow-publish -y
npm trust list unified-google-mcp
```
This authorises GitHub Actions workflow `release.yml` on `20Youssef10/unified-google-mcp` to publish `unified-google-mcp` with provenance attestations, without any npm token stored in GitHub secrets. Enable **Require 2FA for OIDC trusted publishing** on your npm account if you want an extra approval gate for new trusted publishers.

### Optional fallback — `NPM_TOKEN` secret
If you ever need to publish manually outside GitHub Actions, create an npm **Automation** token and add it as the GitHub Actions secret `NPM_TOKEN`; the workflow's OIDC step works without it.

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
