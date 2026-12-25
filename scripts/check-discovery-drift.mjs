#!/usr/bin/env node
/**
 * Weekly approval-manifest drift check.
 *
 * Compares every entry in config/discovery-approved.json against its live
 * Google Discovery document (method existence, HTTP verb, and path template)
 * and writes manifest-drift-report.json.
 *
 * Exit codes:
 *   0 — report written (pass unless --fail-on-drift is set)
 *   1 — drift detected and --fail-on-drift was passed (or I/O failure)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const failOnDrift = process.argv.includes('--fail-on-drift');
const reportPath = new URL('../manifest-drift-report.json', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('../config/discovery-approved.json', import.meta.url), 'utf8'));

const groups = new Map();
for (const e of manifest.entries) {
  const key = `${e.apiName}@${e.version}`;
  if (!groups.has(key)) groups.set(key, { apiName: e.apiName, version: e.version, rootUrl: e.rootUrl, entries: [] });
  groups.get(key).entries.push(e);
}

function collectMethods(doc) {
  const out = new Map();
  const sp = (doc.servicePath ?? '').replace(/^\/+/, '');
  const add = (m) => {
    if (!m || typeof m !== 'object' || !m.id) return;
    const mp = (m.path ?? '').replace(/^\/+/, '');
    out.set(m.id, { ...m, canonicalPath: sp && !mp.startsWith(sp) ? `${sp}${mp}` : mp });
  };
  const walk = (resources) => {
    if (!resources) return;
    for (const r of Array.isArray(resources) ? resources : Object.values(resources)) {
      if (!r || typeof r !== 'object') continue;
      for (const m of Array.isArray(r.methods) ? r.methods : Object.values(r.methods ?? {})) add(m);
      walk(r.resources);
    }
  };
  walk(doc.resources);
  const top = Array.isArray(doc.methods) ? doc.methods : Object.values(doc.methods ?? {});
  for (const m of top) add(m);
  return out;
}

async function fetchDoc(group) {
  const urls = [
    `https://${group.apiName.toLowerCase()}.googleapis.com/$discovery/rest?version=${encodeURIComponent(group.version)}`,
    `https://www.googleapis.com/discovery/v1/apis/${encodeURIComponent(group.apiName)}/${encodeURIComponent(group.version)}/rest`,
    `https://discovery.googleapis.com/discovery/v1/apis/${encodeURIComponent(group.apiName)}/${encodeURIComponent(group.version)}/rest`,
  ];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    for (const url of urls) {
      try {
        const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
        if (!res.ok) continue;
        const doc = await res.json();
        if (doc && doc.rootUrl) return { doc, source: url };
      } catch {
        // try next mirror / retry
      }
    }
  }
  return null;
}

const drift = [];
const unreachableApis = [];
const groupList = [...groups.values()].sort((a, b) => a.apiName.localeCompare(b.apiName));
let checked = 0;

const queue = [...groupList];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length > 0) {
    const g = queue.shift();
    const fetched = await fetchDoc(g);
    if (!fetched) {
      unreachableApis.push(`${g.apiName}@${g.version}`);
      continue;
    }
    const methods = collectMethods(fetched.doc);
    for (const e of g.entries) {
      checked += 1;
      const m = methods.get(e.methodId);
      if (!m) {
        drift.push({ toolName: e.toolName, apiName: e.apiName, version: e.version, methodId: e.methodId, kind: 'missing_method' });
      } else if (m.httpMethod !== e.httpMethod || m.canonicalPath !== e.pathTemplate) {
        drift.push({
          toolName: e.toolName,
          apiName: e.apiName,
          version: e.version,
          methodId: e.methodId,
          kind: 'contract_changed',
          expected: `${e.httpMethod} ${e.pathTemplate}`,
          actual: `${m.httpMethod} ${m.canonicalPath}`,
        });
      }
    }
  }
}));

drift.sort((a, b) => a.toolName.localeCompare(b.toolName));
unreachableApis.sort();
const report = {
  checkedAt: new Date().toISOString(),
  manifestEntries: manifest.entries.length,
  apisChecked: groups.size,
  methodsChecked: checked,
  driftCount: drift.length,
  unreachableApis,
  drift: drift.slice(0, 200),
};
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(`Checked ${checked} manifest methods across ${groups.size} API versions.`);
console.log(`Drift entries: ${drift.length}; unreachable APIs: ${unreachableApis.length} (${unreachableApis.join(', ')})`);
for (const d of drift.slice(0, 30)) console.log(`DRIFT: ${d.kind} ${d.toolName} ${d.methodId} ${d.expected ?? ''} ${d.actual ?? ''}`);
if (failOnDrift && (drift.length > 0 || unreachableApis.length > 0)) process.exit(1);
