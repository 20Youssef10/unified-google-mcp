# Deployment Guide

## 1. Local Execution (STDIO)
Use `MCP_TRANSPORT=stdio` and configure your local MCP client to launch `node dist/index.js` with environment variables injected securely (avoid embedding raw secrets inside shared config files).

## 2. Self-Hosted Container (Streamable HTTP)
The included multi-stage `Dockerfile` builds on `node:26.15.1-alpine` and runs as a non-root user. The container `HEALTHCHECK` honours a runtime `PORT` override (`http://127.0.0.1:${PORT:-8080}/healthz`); CI builds the image and verifies `/healthz` plus Docker health status on a non-default port.

```bash
docker build -t google-ecosystem-mcp .
docker run --rm -p 127.0.0.1:8080:8080 \
  --env-file .env \
  -e MCP_TRANSPORT=http \
  -e HOST=0.0.0.0 \
  -v $(pwd)/.data:/app/.data \
  google-ecosystem-mcp
```

### Hardening Checklist
- Terminate TLS at a reverse proxy (Caddy, Nginx, Cloudflare Tunnel, or Cloud Run) in front of port `8080`.
- Set a strong `MCP_HTTP_BEARER_TOKEN` — or, for multi-user deployments, `MCP_HTTP_BEARER_TOKENS="alias:token,..."` so each user's requests bind to their own stored Google account (set `MCP_HTTP_PUBLIC_URL` so `/.well-known/oauth-protected-resource` advertises the real URL; unauthorized clients receive `401` + `WWW-Authenticate` per RFC 9728).
- Enable `MCP_RATE_LIMIT_RPM` (per-client request budget) for any internet-facing deployment; consider `MCP_READ_CACHE_TTL_MS` (e.g. `30000`) to cut read-amplification costs. HTTP deployments default to 120 requests/minute; `MCP_RATE_LIMIT_RPM=0` is rejected when the OAuth authorization server is enabled.
- **OAuth authorization server exposure:** `MCP_HTTP_OAUTH_SERVER_ENABLED=true` accepts open, unauthenticated client registration with arbitrary HTTPS redirect URIs. Keep it behind a trusted network or allowlisting proxy, and enable `MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true` and/or `MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS` before exposing it to untrusted networks.
- Pin the exposed tool set with `ENABLED_TOOLS` for tenant-scoped deployments (e.g. only Drive + Docs for a content team).
- Set explicit `MCP_ALLOWED_ORIGINS`.
- Mount `.data/` on an encrypted persistent volume or swap `TokenStore` for Secret Manager / PostgreSQL in production. File-backed token/OAuth state stores use a cross-process advisory lockfile and fsynced atomic renames, but the built-in OAuth authorization server keeps live clients/tokens in process memory: run a single replica per shared state file (multi-replica deployments need a shared OAuth state/token backend).
- **OAuth preset defaults:** the local `auth login` CLI defaults to `workspace-read`, while the HTTP OAuth server defaults `MCP_HTTP_OAUTH_GOOGLE_PRESET` to `everything-ro`; pass `--preset` or set `MCP_HTTP_OAUTH_GOOGLE_PRESET` explicitly to align them.
- **Distributed state and rate limiting:** for multiple replicas, set `MCP_RATE_LIMIT_BACKEND=upstash` (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`) for shared sliding-window rate limiting, and configure `MCP_HTTP_OAUTH_STATE_BACKEND=upstash` or `firestore` (`MCP_HTTP_OAUTH_FIRESTORE_PROJECT`) for encrypted shared OAuth state snapshots. The built-in OAuth authorization server keeps live clients/tokens in process memory, so active-active OAuth AS deployments also need sticky sessions or external coordination. Shared backends fail closed (503) if the rate-limit backend is unreachable.
- **CLI onboarding:** generate client configs with `npx -y unified-google-mcp@latest setup --client <id> --write` and verify deployments with `doctor` / `--http-url`.
- Verify `GET /healthz` reports `26.15.1` (or newer patched LTS) to confirm CVE-2026-143945 remediation. Encrypted envelopes are written as `v: 2` (`scrypt N=32768`) and remain backwards-compatible with existing `v: 1` files.
- For Firebase admin and the full GCP suite, prefer a dedicated service account with ADC (`GOOGLE_APPLICATION_CREDENTIALS`) over human OAuth tokens; grant it the narrowest per-product IAM roles you actually use.
- Keep `READ_ONLY=true` unless a workflow genuinely requires writes; destructive tools (`google_keep_delete_note`, `google_firestore_delete_document`, `google_firebase_rtdb_delete_data`, `google_cloud_set_project_iam_policy`, …) remain confirmation-gated (interactive elicitation where the client supports it, `_confirm: true` otherwise) even then.
- Disable the official remote MCP proxy with `MCP_PROXY_ENABLED=false` if outbound connections to Google's managed MCP servers are unwanted.
