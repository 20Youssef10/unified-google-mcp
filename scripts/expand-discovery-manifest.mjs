#!/usr/bin/env node
/**
 * Reproducible approval-manifest generator for priority Google Discovery APIs.
 *
 * Usage:
 *   node scripts/expand-discovery-manifest.mjs            # dry-run summary
 *   node scripts/expand-discovery-manifest.mjs --apply    # update config/discovery-approved.json
 *
 * Every entry is derived from a live Discovery document (rootUrl, pathTemplate,
 * methodId, httpMethod and OAuth scopes). Security invariants enforced here and
 * re-verified by CI (test/remediation.test.ts T-1 and test/gap-closure.test.ts):
 *   - riskLevel "read" is only assigned to GET methods (or methodIds in
 *     READ_ONLY_NON_GET_METHODS) whose scopes are read-capable and satisfied by
 *     SCOPE_PRESETS['everything-ro'] (cloud-platform -> cloud-platform.read-only).
 *   - Non-read entries always carry at least one OAuth scope, and DELETE or
 *     delete-like methods are classified `destructive` (confirmation-gated).
 *   - rootUrl is restricted to https://*.googleapis.com/.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const apply = process.argv.includes('--apply');
const list = JSON.parse(readFileSync(new URL('./tier1-discovery-apis.json', import.meta.url), 'utf8'));
const manifestUrl = new URL('config/discovery-approved.json', root);
const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));

// Load scope helpers directly from src/auth/types.ts via Node type stripping
// (no prior `npm run build` required).
const typesInfo = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      "import { SCOPE_PRESETS, SCOPE_IMPLICATIONS, WRITE_SCOPES } from './src/auth/types.ts';" +
        "console.log(JSON.stringify({ro:SCOPE_PRESETS['everything-ro'].scopes, impl:SCOPE_IMPLICATIONS, writeScopes:[...WRITE_SCOPES]}))",
    ],
    { cwd: root.pathname, encoding: 'utf8' },
  ),
);
// Recompute isWriteScope / scopeSatisfiedBy in pure JS identically to src/auth/types.ts.
const READ_SUFFIXES = ['.readonly', '.read', '.read_only', '_read_only', 'read-only'];
const READ_EXCEPTIONS = new Set([
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
]);
const WRITE_SCOPES_SET = new Set(typesInfo.writeScopes);
function isWriteScope(scope) {
  if (READ_EXCEPTIONS.has(scope)) return false;
  if (WRITE_SCOPES_SET.has(scope)) return true;
  const tail = scope.slice(scope.lastIndexOf('/') + 1);
  return !READ_SUFFIXES.some((s) => tail.endsWith(s));
}
const roSet = new Set(typesInfo.ro);
function satisfiedByEverythingRo(scope) {
  if (roSet.has(scope)) return true;
  for (const g of roSet) {
    if ((typesInfo.impl[g] ?? []).includes(scope)) return true;
  }
  return false;
}

const discoverySrc = readFileSync(new URL('src/discovery/discovery-engine.ts', root), 'utf8');
const allowSection = discoverySrc.split('READ_ONLY_NON_GET_METHODS')[1].split(']);')[0];
const allowReadPost = new Set([...allowSection.matchAll(/'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]));

const CLOUD = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';

function slug(text) {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function collectMethods(doc) {
  const out = [];
  const walk = (resources) => {
    if (!resources) return;
    const list = Array.isArray(resources) ? resources : Object.values(resources);
    for (const r of list) {
      if (!r || typeof r !== 'object') continue;
      const methods = Array.isArray(r.methods) ? r.methods : Object.values(r.methods ?? {});
      for (const m of methods) if (m && typeof m === 'object') out.push(m);
      walk(r.resources);
    }
  };
  walk(doc.resources);
  const top = Array.isArray(doc.methods) ? doc.methods : Object.values(doc.methods ?? {});
  for (const m of top) if (m && typeof m === 'object') out.push(m);
  return out;
}

function requiredPathParams(m) {
  const params = m.parameters ?? {};
  const names = [...(m.path ?? '').matchAll(/\{(?:\+)?([a-zA-Z0-9_]+)\}/g)].map((x) => x[1]);
  return names.filter((n) => params[n]?.required).length;
}

function methodScore(m) {
  const id = (m.id ?? '').toLowerCase();
  let s = 0;
  for (const verb of ['get', 'list', 'search', 'query', 'lookup']) {
    if (id.endsWith('.' + verb)) s += 12;
  }
  if (id.includes('operations.')) s -= 15;
  s -= requiredPathParams(m) * 3;
  if ((m.path ?? '').length > 100) s -= 3;
  return s;
}

function classifyMethod(m, httpMethod) {
  const scopes = (m.scopes ?? []).filter((s) => s.startsWith('https://'));
  const normalised = scopes.map((s) => (s === CLOUD ? CLOUD_RO : s));
  const roScopes = [...new Set(normalised.filter((s) => !isWriteScope(s) && satisfiedByEverythingRo(s)))].sort();
  if ((httpMethod === 'GET' || allowReadPost.has(m.id ?? '')) && (roScopes.length > 0 || (httpMethod !== 'GET' && scopes.length === 0))) {
    return { riskLevel: 'read', requiredScopes: roScopes.slice(0, 1) };
  }
  if (scopes.length === 0) return null; // non-read without an OAuth scope is skipped
  // Prefer API-specific scopes over broad cloud-platform; among those prefer read-only-suffix scopes if none else narrowest non-cloud first.
  const ranked = [...scopes].sort((a, b) => (a === CLOUD ? 1 : 0) - (b === CLOUD ? 1 : 0) || a.length - b.length);
  const tokens = slug(m.id ?? '').split('_');
  const isDelete = httpMethod === 'DELETE' || tokens.some((t) => ['delete', 'remove', 'purge', 'destroy', 'batchdelete'].includes(t));
  const isSend = tokens.some((t) => ['send', 'notify', 'share'].includes(t));
  const riskLevel = isDelete ? 'destructive' : isSend ? 'external_send' : 'write';
  return { riskLevel, requiredScopes: [ranked[0]] };
}

async function fetchJson(url, timeoutMs = 20_000) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.json();
}

const index = await fetchJson('https://discovery.googleapis.com/discovery/v1/apis?preferred=true&fields=items(name,version)&maxResults=500');
const preferredVersion = new Map((index.items ?? []).map((i) => [i.name, i.version]));

const existingNames = new Set(manifest.entries.map((e) => e.toolName));
const existingKeys = new Set(manifest.entries.map((e) => `${e.apiName}@${e.version}#${e.methodId}`));
const additions = [];
const failures = [];

const nameOwner = new Map(manifest.entries.map((e) => [e.toolName, `${e.apiName}@${e.version}#${e.methodId}`]));

// 1. Fetch Discovery documents in parallel (pure network I/O).
const fetched = [];
const queue = [...list.apis].sort();
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length > 0) {
    const apiName = queue.shift();
    try {
      const version = preferredVersion.get(apiName) ?? list.fallbackVersions?.[apiName];
      if (!version) {
        failures.push({ apiName, reason: 'not in live preferred Discovery index' });
        continue;
      }
      let doc;
      const urls = [
        `https://${apiName.toLowerCase()}.googleapis.com/$discovery/rest?version=${encodeURIComponent(version)}`,
        `https://www.googleapis.com/discovery/v1/apis/${encodeURIComponent(apiName)}/${encodeURIComponent(version)}/rest`,
        `https://discovery.googleapis.com/discovery/v1/apis/${encodeURIComponent(apiName)}/${encodeURIComponent(version)}/rest`,
      ];
      for (const url of urls) {
        try {
          doc = await fetchJson(url);
          break;
        } catch {
          // try next mirror
        }
      }
      if (!doc) throw new Error('All Discovery document mirrors failed');
      const rootUrl = doc.rootUrl;
      if (typeof rootUrl !== 'string' || !rootUrl.startsWith('https://') || !rootUrl.endsWith('.googleapis.com/')) {
        throw new Error(`Unexpected rootUrl ${rootUrl}`);
      }
      fetched.push({ apiName, version, rootUrl, doc });
    } catch (err) {
      failures.push({ apiName, reason: String(err.message ?? err) });
    }
  }
}));
fetched.sort((a, b) => a.apiName.localeCompare(b.apiName));
failures.sort((a, b) => a.apiName.localeCompare(b.apiName));

// 2. Select and assign deterministic tool names sequentially (idempotent).
for (const { apiName, version, rootUrl, doc } of fetched) {
  const methods = collectMethods(doc)
    .filter((m) => m.id && m.path && !m.path.includes('..') && !m.path.startsWith('http'))
    .filter((m) => !m.supportsMediaDownload && !m.streaming)
    .filter((m) => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(m.httpMethod))
    .filter((m) => !existingKeys.has(`${apiName}@${version}#${m.id}`));

  const buckets = { read: [], write: [], destructive: [], external_send: [] };
  for (const m of methods) {
    const c = classifyMethod(m, m.httpMethod);
    if (c) buckets[c.riskLevel].push({ m, c });
  }
  for (const b of Object.values(buckets)) {
    b.sort((a, b) => methodScore(b.m) - methodScore(a.m) || a.m.id.localeCompare(b.m.id));
  }
  const existingCount = manifest.entries.filter((e) => e.apiName === apiName && e.version === version).length;
  const remainingBudget = Math.max(0, list.maxMethodsPerApi - existingCount);
  const ordered = [
    ...buckets.read.slice(0, 35),
    ...buckets.write.slice(0, 14),
    ...buckets.destructive.slice(0, 8),
    ...buckets.external_send.slice(0, 5),
  ].slice(0, remainingBudget);

  for (const { m, c } of ordered) {
    const key = `${apiName}@${version}#${m.id}`;
    const tail = m.id.startsWith(`${apiName}.`) ? m.id.slice(apiName.length + 1) : m.id;
    const base = `google_discovery_${slug(apiName)}_${slug(tail)}`.replace(/_+/g, '_').slice(0, 110).replace(/_+$/, '');
    let toolName = base;
    if (existingNames.has(toolName) && nameOwner.get(toolName) !== key) {
      const hash = createHash('sha256').update(key).digest('hex').slice(0, 8);
      toolName = `${base.slice(0, 101)}_${hash}`;
    }
    if (existingNames.has(toolName) && nameOwner.get(toolName) !== key) continue;
    existingNames.add(toolName);
    nameOwner.set(toolName, key);
    existingKeys.add(key);
    const sp = (doc.servicePath ?? '').replace(/^\/+/, '');
    const mp = m.path.replace(/^\/+/, '');
    const pathTemplate = sp && !mp.startsWith(sp) ? `${sp}${mp}` : mp;
    additions.push({
      toolName,
      apiName,
      version,
      methodId: m.id,
      httpMethod: m.httpMethod,
      rootUrl,
      pathTemplate,
      requiredScopes: c.requiredScopes,
      riskLevel: c.riskLevel,
    });
  }
}
additions.sort((a, b) => a.toolName.localeCompare(b.toolName));

// Final structural validation before writing.
for (const e of additions) {
  if (!/^google_[a-z0-9_]+$/.test(e.toolName)) throw new Error(`Invalid toolName ${e.toolName}`);
  if (!/^[a-zA-Z0-9_-]+$/.test(e.apiName)) throw new Error(`Invalid apiName ${e.apiName}`);
  if (e.riskLevel === 'read') {
    if (e.httpMethod !== 'GET' && !allowReadPost.has(e.methodId)) throw new Error(`Non-GET read ${e.methodId}`);
    if (e.requiredScopes.some((s) => isWriteScope(s) || !satisfiedByEverythingRo(s))) {
      throw new Error(`Read entry scope violation on ${e.toolName}`);
    }
  } else if (e.requiredScopes.length === 0) {
    throw new Error(`Non-read without scope ${e.toolName}`);
  }
}

const next = { ...manifest, entries: [...manifest.entries, ...additions] };
const byRisk = {};
for (const e of next.entries) byRisk[e.riskLevel] = (byRisk[e.riskLevel] ?? 0) + 1;
console.log(JSON.stringify({ applied: apply, added: additions.length, total: next.entries.length, byRisk, failures }, null, 2));
if (apply) writeFileSync(manifestUrl, JSON.stringify(next, null, 2) + '\n', { mode: 0o644 });
