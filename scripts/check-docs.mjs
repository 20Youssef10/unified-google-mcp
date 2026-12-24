#!/usr/bin/env node
/**
 * P2-13 / L-01 / P2-12 — documentation drift guard.
 * Fails when the example env module list, the approval manifest count, or the
 * headline documentation tool counts drift from the built registry.
 * Run AFTER `npm run build` (uses dist/ via scripts/derive-counts.mjs).
 */
import { readFileSync } from 'node:fs';
import { deriveCounts } from './derive-counts.mjs';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
let failures = 0;
function check(label, condition) {
  if (condition) {
    console.log(`PASS: ${label}`);
  } else {
    console.error(`FAIL: ${label}`);
    failures += 1;
  }
}

// 1. .env.example ENABLED_MODULES === DEFAULT_ENABLED_MODULES
const envSource = read('src/config/env.ts');
const block = /export const DEFAULT_ENABLED_MODULES = \[([\s\S]*?)\] as const;/.exec(envSource)?.[1] ?? '';
const defaults = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const exampleLine = read('.env.example')
  .split('\n')
  .find((line) => line.startsWith('ENABLED_MODULES='));
const exampleList = exampleLine ? exampleLine.slice('ENABLED_MODULES='.length).split(',') : [];
check('.env.example ENABLED_MODULES matches DEFAULT_ENABLED_MODULES', JSON.stringify(defaults) === JSON.stringify(exampleList));

// 2. Stale claims removed and headline counts derived from the built registry.
const readOnly = await deriveCounts({ READ_ONLY: 'true', LOG_LEVEL: 'error' });
const writeDefault = await deriveCounts({ READ_ONLY: 'false', LOG_LEVEL: 'error' });
const writeOptIns = await deriveCounts({
  READ_ONLY: 'false', LOG_LEVEL: 'error',
  MCP_CLOUD_SECRET_WRITE: 'true', MCP_CLOUD_IAM_KEY_WRITE: 'true', MCP_FIREBASE_CRASHLYTICS_ALPHA: 'true',
});
const manifest = JSON.parse(read('config/discovery-approved.json'));
const readme = read('README.md');
check('README has no "81 modules" drift', !readme.includes('81 modules'));
check('README has no "26 vetted" drift', !readme.includes('26 vetted'));
check(`README states derived module count (${readOnly.modules})`, readme.includes(`${readOnly.modules} modules`));
check(`README states derived approved entry count (${manifest.entries.length})`, readme.includes(`${manifest.entries.length} approved entries`));
check(`README states derived read-only count (${readOnly.total})`, readme.includes(`**${readOnly.total} exposed`));
check(`README states derived write count (${writeOptIns.total})`, readme.includes(`**${writeOptIns.total} total registered`));
check(`README states derived default write count (${writeDefault.total})`, readme.includes(`default write-enabled is ${writeDefault.total}`));

const catalog = read('docs/integration-catalog.md');
check('catalog has no "81 modules" drift', !catalog.includes('81 modules'));
check('catalog has no "26 vetted" drift', !catalog.includes('26 vetted'));
check('catalog states derived module count', catalog.includes(`${readOnly.modules} modules`));
const requirements = read('docs/requirements.md');
check('requirements has no "81 modules" drift', !requirements.includes('81 modules'));

// 3. package.json version has a matching CHANGELOG section.
const pkg = JSON.parse(read('package.json'));
const changelog = read('CHANGELOG.md');
check(`CHANGELOG has a section for ${pkg.version}`, changelog.includes(`## [${pkg.version}]`));

if (failures > 0) {
  console.error(`\nDocumentation drift check failed: ${failures} issue(s).`);
  process.exitCode = 1;
} else {
  console.log('\nDocumentation drift check passed.');
}
