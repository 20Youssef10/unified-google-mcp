# Unified Google Ecosystem MCP Server

A modular, zero-framework TypeScript platform exposing Google Workspace, Google Cloud, Maps Platform, YouTube, Developer Knowledge, and approval-gated Discovery APIs through a single **Model Context Protocol (MCP) v2** interface.

## Key Characteristics
- **MCP SDK v2 (`@modelcontextprotocol/server@2.6.0`):** Supports the `2026-07-28` MCP specification over both **STDIO** (local) and **Streamable HTTP** (self-hosted).
- **Zero HTTP Framework:** Uses Node.js built-in `node:http` with `@modelcontextprotocol/node` (`2.1.3`).
- **Node.js `>=26.15.1` LTS:** Active LTS line pinned to include the CVE-2026-143945 security patch.
- **Hybrid Integration Layer:** Combines official Google-managed remote MCP servers, curated direct REST adapters (`googleapis@191.0.0`), and approval-gated Discovery API `v1` tool generation.
- **Security First:** Multi-account OAuth 2.0 + PKCE, AES-256-GCM + AAD encrypted token storage, fail-closed Bearer auth on HTTP, `RAW` Sheets default against formula injection, strict read/write separation, confirmation gates, and redacted Pino audit logs.

## Quick Start
```bash
cp .env.example .env
# Populate GOOGLE_MCP_MASTER_KEY, OAuth credentials, and (for HTTP) MCP_HTTP_BEARER_TOKEN
npm ci
npm run build
npm test

# Authenticate an account (local PKCE loopback flow)
npm run auth -- login --account work --preset workspace-read

# Run locally over STDIO
npm run start:stdio

# Run self-hosted over Streamable HTTP
npm run start:http
```

## Documentation
- [Requirements](docs/requirements.md)
- [Architecture & Diagrams](docs/architecture.md)
- [System Design & Contracts](docs/system-design.md)
- [Security Architecture](docs/security-architecture.md)
- [Integration Catalogue](docs/integration-catalog.md)
- [Dynamic API Discovery Design](docs/api-discovery-design.md)
- [Implementation Roadmap](docs/implementation-roadmap.md)
- [Setup Guide](docs/setup.md)
- [Development Guide](docs/development.md)
- [Deployment Guide](docs/deployment.md)
- [Contributing](CONTRIBUTING.md)

## Licence
MIT
