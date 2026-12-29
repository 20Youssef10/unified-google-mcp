# Client configuration examples

These are copy-ready examples for the clients supported by `unified-google-mcp setup`.
Prefer generating a config tailored to your environment and installed version:

```bash
npx -y unified-google-mcp@latest clients
npx -y unified-google-mcp@latest setup --client cursor --write
npx -y unified-google-mcp@latest setup --client claude-code --transport http --print
```

- Replace `<GOOGLE_MCP_MASTER_KEY>`, `<GOOGLE_OAUTH_CLIENT_ID>`, `<GOOGLE_OAUTH_CLIENT_SECRET>` and `<GOOGLE_API_KEY>` with your values (or let `setup` read them from `.env` / the environment).
- For headless/service deployments, remove the OAuth entries and set `GOOGLE_APPLICATION_CREDENTIALS` (or use ADC) instead.
- Generated configs may contain secrets; `setup --write` writes them with mode `0600`. Use `--no-secrets` to emit placeholders.
- Streamable HTTP examples assume `npx -y unified-google-mcp@latest --transport http` is running and you set a bearer token (`MCP_HTTP_BEARER_TOKEN` / `MCP_HTTP_BEARER_TOKENS`).
- See [docs/clients.md](../docs/clients.md) for exact paths, format caveats, HTTP variants and interpolation syntax per client.
