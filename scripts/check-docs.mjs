#!/usr/bin/env node
/**
 * P2-13 / L-01 — documentation drift guard.
 * Fails when the example env module list or the headline documentation counts
 * drift from the source of truth.
 */
import { readFileSync } from 'node:fs';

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

// 2. Stale claims removed and headline counts present.
const readme = read('README.md');
check('README has no "81 modules" drift', !readme.includes('81 modules'));
check('README has no "26 vetted" drift', !readme.includes('26 vetted'));
check('README states 80 modules', readme.includes('80 modules'));
check('README states 80 approved entries', readme.includes('80 approved entries'));
check('README states 332 read-only tools', readme.includes('332'));

const catalog = read('docs/integration-catalog.md');
check('catalog has no "81 modules" drift', !catalog.includes('81 modules'));
check('catalog has no "26 vetted" drift', !catalog.includes('26 vetted'));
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
