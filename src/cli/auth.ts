import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { loadConfig } from '../config/env.js';
import { assertValidAccountId, EncryptedFileTokenStore } from '../auth/encrypted-token-store.js';
import { OAuthManager } from '../auth/oauth-manager.js';
import { SCOPE_PRESETS, toReadOnlyScopes } from '../auth/types.js';

export function parseCliArgs(argv: readonly string[]): {
  command: string;
  account: string;
  preset: string;
  scopes: string[];
} {
  let command = argv[0] ?? 'help';
  let account = 'default';
  let preset = 'workspace-read';
  let customScopes: string[] = [];

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--account' && next) {
      account = next;
      i += 1;
    } else if (arg === '--preset' && next) {
      preset = next;
      i += 1;
    } else if (arg === '--scopes' && next) {
      customScopes = next.split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
    }
  }

  const presetDef = SCOPE_PRESETS[preset];
  const scopes = customScopes.length > 0 ? customScopes : presetDef ? [...presetDef.scopes] : [];
  return { command, account, preset, scopes };
}

export async function runAuthCli(argv: readonly string[]): Promise<void> {
  const config = loadConfig();
  const { command, account, preset, scopes: requestedScopes } = parseCliArgs(argv);
  // M-09: READ_ONLY strips write scopes before the Google consent request so
  // the stored token never carries write authority (the security doc promises
  // this). parseCliArgs stays pure for its unit tests.
  const scopes = config.READ_ONLY ? toReadOnlyScopes(requestedScopes) : requestedScopes;

  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(
      [
        'Google Ecosystem MCP — Auth CLI',
        '',
        'Usage:',
        '  google-ecosystem-mcp auth login --account <alias> --preset <preset> [--scopes <csv>]',
        '  google-ecosystem-mcp auth list',
        '  google-ecosystem-mcp auth revoke --account <alias>',
        '  google-ecosystem-mcp auth presets',
        '',
        // LOW-003: the preset list is derived from SCOPE_PRESETS so newly added
        // presets (firebase-read, firebase-admin, ...) can never go missing here.
        `Presets: ${Object.keys(SCOPE_PRESETS).join(', ')} (default: workspace-read)`,
        'Note: local `auth login` defaults to workspace-read (least privilege), while the HTTP',
        'OAuth server default MCP_HTTP_OAUTH_GOOGLE_PRESET is everything-ro — pass --preset',
        'explicitly for cloud/other APIs or set MCP_HTTP_OAUTH_GOOGLE_PRESET to align them.',
        '',
      ].join('\n'),
    );
    return;
  }

  if (command === 'presets') {
    for (const p of Object.values(SCOPE_PRESETS)) {
      const flag = p.containsRestrictedScopes ? ' [RESTRICTED SCOPES]' : ' [non-sensitive]';
      process.stdout.write(`- ${p.id}${flag}: ${p.description}\n`);
    }
    return;
  }

  if (!config.GOOGLE_MCP_MASTER_KEY) {
    throw new Error('GOOGLE_MCP_MASTER_KEY is required (at least 16 chars) to access the encrypted token store.');
  }

  const tokenStore = new EncryptedFileTokenStore(config.GOOGLE_MCP_TOKEN_STORE_PATH, config.GOOGLE_MCP_MASTER_KEY);

  if (command === 'list') {
    const accounts = await tokenStore.listAccounts();
    if (accounts.length === 0) {
      process.stdout.write('No authenticated accounts stored.\n');
      return;
    }
    for (const id of accounts) {
      const bundle = await tokenStore.get(id);
      process.stdout.write(`- ${id} (${bundle?.scopes.length ?? 0} scopes, updated ${bundle?.updatedAt ?? 'unknown'})\n`);
    }
    return;
  }

  if (command === 'revoke') {
    // M-09: best-effort upstream revocation before deleting the local copy.
    const bundle = await tokenStore.get(account);
    const upstreamToken = bundle?.refreshToken ?? bundle?.accessToken;
    if (upstreamToken) {
      try {
        const res = await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: upstreamToken }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) process.stderr.write(`Warning: Google token revocation returned HTTP ${res.status}.\n`);
      } catch (err) {
        process.stderr.write(`Warning: could not reach Google revocation endpoint: ${String(err)}.\n`);
      }
    }
    await tokenStore.delete(account);
    process.stdout.write(`Revoked upstream (best-effort) and removed stored credentials for account "${account}".\n`);
    return;
  }

  if (command === 'login') {
    assertValidAccountId(account);
    if (scopes.length === 0) {
      throw new Error(`Unknown preset "${preset}". Run "auth presets" to view valid presets.`);
    }
    const presetDef = SCOPE_PRESETS[preset];
    if (presetDef?.containsRestrictedScopes) {
      process.stdout.write(
        'WARNING: This preset includes Google restricted OAuth scopes. Ensure your GCP project is Internal or Testing mode.\n',
      );
    }

    const state = randomBytes(24).toString('base64url');
    const callbackServer = createServer();

    await new Promise<void>((resolve) => callbackServer.listen(0, '127.0.0.1', () => resolve()));
    const address = callbackServer.address();
    if (!address || typeof address === 'string') {
      callbackServer.close();
      throw new Error('Failed to bind local OAuth callback port.');
    }

    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    const oauthManager = new OAuthManager({
      clientId: config.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET,
      redirectUri,
      tokenStore,
    });

    const { url, codeVerifier } = await oauthManager.createAuthorizationUrl(scopes, state);
    process.stdout.write(`\nOpen this URL in your browser to authorise account "${account}":\n\n${url}\n\nWaiting for loopback callback on ${redirectUri} ...\n`);

    const code = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        callbackServer.close();
        reject(new Error('OAuth login timed out after 5 minutes.'));
      }, 5 * 60_000);

      callbackServer.on('request', (req, res) => {
        let reqUrl: URL;
        try { reqUrl = new URL(req.url ?? '/', redirectUri); } catch { res.writeHead(400, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' }).end('Invalid request URL.'); return; }
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404).end('Not found');
          return;
        }
        const returnedState = reqUrl.searchParams.get('state');
        const authCode = reqUrl.searchParams.get('code');
        const oauthError = reqUrl.searchParams.get('error');

        if (oauthError) {
          res.writeHead(400, { 'content-type': 'text/plain' }).end(`Authorisation failed: ${oauthError}`);
          clearTimeout(timeout);
          callbackServer.close();
          reject(new Error(`OAuth authorisation error: ${oauthError}`));
          return;
        }

        const stateMatch = Boolean(returnedState && Buffer.byteLength(returnedState) === Buffer.byteLength(state) && timingSafeEqual(Buffer.from(returnedState), Buffer.from(state)));
        if (!stateMatch || !authCode) {
          res.writeHead(400, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' }).end('Invalid OAuth state or missing code.');
          return;
        }

        res.writeHead(200, { 'content-type': 'text/plain' }).end('Authorisation complete. You may close this tab.');
        clearTimeout(timeout);
        callbackServer.close();
        resolve(authCode);
      });
    });

    const bundle = await oauthManager.exchangeCode(account, code, codeVerifier, scopes);
    process.stdout.write(`Account "${account}" authorised successfully (${bundle.scopes.length} scope(s) stored encrypted).\n`);
    return;
  }

  throw new Error(`Unknown auth command "${command}". Run "auth help" for usage.`);
}
