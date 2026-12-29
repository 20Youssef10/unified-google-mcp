#!/usr/bin/env node
/**
 * End-to-end package verification against a real `npm pack` tarball.
 * Runs in CI on every push/PR (after build) and in release.yml before tagging
 * a release or publishing to npm. Does NOT publish anything to the registry.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const packJson = execFileSync('npm', ['pack', '--json'], { cwd: root, encoding: 'utf8' });
// `prepack` runs npm run build, whose output may precede JSON on stdout.
const jsonStart = packJson.indexOf('[\n');
const packed = JSON.parse(packJson.slice(jsonStart));
const entry = packed[0];
const tarball = join(root, entry.filename);
const paths = entry.files.map((f) => f.path);

function assert(cond, msg) {
  if (!cond) {
    console.error(`PACKAGE VERIFY FAIL: ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`PACKAGE VERIFY PASS: ${msg}`);
  }
}

assert(paths.includes('dist/index.js'), 'tarball contains dist/index.js');
assert(paths.includes('config/discovery-approved.json'), 'tarball contains config/discovery-approved.json');
assert(paths.includes('README.md') && paths.includes('LICENSE'), 'tarball contains README.md and LICENSE');
assert(paths.includes('llms.txt') && paths.includes('docs/quickstart.md') && paths.includes('docs/clients.md') && paths.includes('skills/unified-google-mcp/SKILL.md'), 'tarball contains agent onboarding docs and skill');
assert(paths.includes('examples/README.md'), 'tarball contains client config examples');
assert(!paths.some((p) => p.startsWith('docs/review')), 'tarball excludes gitignored docs/review');
assert(!paths.some((p) => p.startsWith('test/')), 'tarball excludes test sources');

const indexJs = readFileSync(join(root, 'dist/index.js'), 'utf8');
assert(indexJs.startsWith('#!/usr/bin/env node'), 'dist/index.js retains node shebang');
assert(pkg.bin['unified-google-mcp'] === './dist/index.js', 'bin.unified-google-mcp is mapped');

// Install the packed tarball into an isolated temp prefix (no registry access needed for local tarball? npm installs deps from registry in CI, which is fine and verifies real consumer install).
const tmp = mkdtempSync(join(tmpdir(), 'ugm-pkg-e2e-'));
try {
  writeFileSync(join(tmp, 'package.json'), JSON.stringify({ name: 'ugm-consumer-smoke', private: true, version: '1.0.0' }));
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', tarball], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' });
  const binDir = join(tmp, 'node_modules/.bin');
  const versionOut = execFileSync(join(binDir, 'unified-google-mcp'), ['--version'], { cwd: tmp, encoding: 'utf8' }).trim();
  assert(versionOut === pkg.version, `installed bin unified-google-mcp --version prints ${pkg.version} (got ${versionOut})`);
  const aliasVersion = execFileSync(join(binDir, 'google-ecosystem-mcp'), ['--version'], { cwd: tmp, encoding: 'utf8' }).trim();
  assert(aliasVersion === pkg.version, 'installed alias bin google-ecosystem-mcp works');
  const helpOut = execFileSync(join(binDir, 'unified-google-mcp'), ['--help'], { cwd: tmp, encoding: 'utf8' });
  assert(helpOut.includes('Usage:'), 'installed bin --help renders usage');
  const validateOut = execFileSync(join(binDir, 'unified-google-mcp'), ['discovery', 'manifest', 'validate'], { cwd: tmp, encoding: 'utf8' });
  assert(/VALID — \d+ entries/.test(validateOut), 'installed bin discovery manifest validate uses bundled manifest from foreign cwd');

  const clientsOut = JSON.parse(execFileSync(join(binDir, 'unified-google-mcp'), ['clients', '--json'], { cwd: tmp, encoding: 'utf8' }));
  assert(Array.isArray(clientsOut) && clientsOut.some((c) => c.id === 'cursor') && clientsOut.some((c) => c.id === 'codex'), 'installed bin clients --json lists supported clients');
  const setupOut = execFileSync(join(binDir, 'unified-google-mcp'), ['setup', '--client', 'cursor', '--no-secrets', '--print'], { cwd: tmp, encoding: 'utf8' });
  assert(setupOut.includes('"mcpServers"') && setupOut.includes(`unified-google-mcp@${pkg.version}`), 'installed bin setup --print generates a client config');
  const doctorEnv = { ...process.env, GOOGLE_MCP_MASTER_KEY: 'pkg-e2e-master-key-0123456789', GOOGLE_MCP_TOKEN_STORE_PATH: join(tmp, 'tokens.enc.json') };
  const doctorOut = JSON.parse(execFileSync(join(binDir, 'unified-google-mcp'), ['doctor', '--json'], { cwd: tmp, encoding: 'utf8', env: doctorEnv }));
  assert(doctorOut.ok === true && doctorOut.version === pkg.version, 'installed bin doctor --json passes and reports package version');

  // Verify manifest fallback from a foreign cwd (no ./config/discovery-approved.json in tmp).
  const checkCode = `
    import { loadApprovedManifest, bundledManifestPath } from '${join(tmp, 'node_modules/unified-google-mcp/dist/discovery/discovery-engine.js').replaceAll('\\\\', '/') }';
    const m = await loadApprovedManifest('./config/discovery-approved.json');
    console.log(JSON.stringify({ count: m.entries.length, bundled: bundledManifestPath().includes('node_modules') }));
  `;
  const manifestOut = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', checkCode], { cwd: tmp, encoding: 'utf8' }).trim(),
  );
  assert(manifestOut.count > 1000, `bundled Discovery manifest loads from foreign cwd (${manifestOut.count} entries)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
  if (process.env.KEEP_PACKED_TARBALL !== '1') rmSync(tarball, { force: true });
}

if (process.exitCode) process.exit(process.exitCode);
console.log('All package E2E checks passed.');
