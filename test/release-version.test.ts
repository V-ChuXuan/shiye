import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const SEMVER = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;
const HARDCODED_VERSION_ASSERTION = /assert\.(?:strictEqual|equal)\((?:[^;\n]*(?:\.version\b|getVersion\(\))[^;\n]*,\s*['"](\d+\.\d+\.\d+(?:-[\w.-]+)?)['"]|\s*['"](\d+\.\d+\.\d+(?:-[\w.-]+)?)['"]\s*,[^;\n]*(?:\.version\b|getVersion\(\)))/;
const HARDCODED_REPORT_VERSION = /\bversion\s*:\s*['"](\d+\.\d+\.\d+(?:-[\w.-]+)?)['"]/;

function checkLockfileVersion(expected: string, lock: { version?: unknown; packages?: Record<string, { version?: unknown }> }): string[] {
  const issues: string[] = [];
  if (lock.version !== expected) {
    issues.push(`package-lock.json "version" is ${JSON.stringify(lock.version)}, expected ${JSON.stringify(expected)}; update package-lock.json to match package.json (or run npm install --package-lock-only).`);
  }
  const rootPackageVersion = lock.packages?.['']?.version;
  if (rootPackageVersion !== expected) {
    issues.push(`package-lock.json packages[""].version is ${JSON.stringify(rootPackageVersion)}, expected ${JSON.stringify(expected)}; update package-lock.json to match package.json (or run npm install --package-lock-only).`);
  }
  return issues;
}

function checkReadmeVersion(file: string, content: string, expected: string, altPrefix: string): string[] {
  const issues: string[] = [];
  const badgeMatches = [...content.matchAll(/https:\/\/img\.shields\.io\/badge\/version-([0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?)-/g)];
  if (!badgeMatches.length) {
    issues.push(`${file} is missing a Shields version badge matching package.json (${expected}); add https://img.shields.io/badge/version-${expected}-...`);
  } else {
    for (const match of badgeMatches) {
      if (match[1] !== expected) {
        issues.push(`${file} version badge declares ${match[1]}, expected ${expected}; update badge/version-${match[1]}- to badge/version-${expected}- to match package.json.`);
      }
    }
  }
  const altPattern = new RegExp(`alt="${altPrefix} ([0-9]+\\.[0-9]+\\.[0-9]+(?:-[\\w.-]+)?)"`, 'g');
  const altMatches = [...content.matchAll(altPattern)];
  if (!altMatches.length) {
    issues.push(`${file} is missing version badge alt text "${altPrefix} ${expected}"; update alt text to match package.json.`);
  } else {
    for (const match of altMatches) {
      if (match[1] !== expected) {
        issues.push(`${file} version badge alt text declares "${altPrefix} ${match[1]}", expected "${altPrefix} ${expected}"; update it to match package.json.`);
      }
    }
  }
  return issues;
}

function findHardcodedScriptVersions(file: string, source: string): string[] {
  const issues: string[] = [];
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const assertionMatch = HARDCODED_VERSION_ASSERTION.exec(line);
    if (assertionMatch) {
      const literal = assertionMatch[1] || assertionMatch[2];
      issues.push(`${file}:${index + 1} hardcodes app version "${literal}" in an assertion; read version dynamically from package.json instead.`);
      continue;
    }
    const reportMatch = HARDCODED_REPORT_VERSION.exec(line);
    if (reportMatch && !/\bname\s*:\s*['"]/.test(line)) {
      issues.push(`${file}:${index + 1} hardcodes app version "${reportMatch[1]}" in a report/object literal; read version dynamically from package.json instead.`);
    }
  }
  return issues;
}

test('package.json, package-lock.json, README.md and README.en.md declare the same release version', async () => {
  const manifest = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  assert.match(manifest.version, SEMVER, 'package.json version must be a valid semver string.');
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8')) as { version?: unknown; packages?: Record<string, { version?: unknown }> };
  const issues = [
    ...checkLockfileVersion(manifest.version, lock),
    ...checkReadmeVersion('README.md', await readFile('README.md', 'utf8'), manifest.version, '版本'),
    ...checkReadmeVersion('README.en.md', await readFile('README.en.md', 'utf8'), manifest.version, 'Version'),
  ];
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('scripts derive the app version from package.json instead of hardcoding release literals', async () => {
  const entries = (await readdir('scripts')).filter(name => name.endsWith('.mjs')).sort();
  const issues: string[] = [];
  for (const name of entries) {
    const file = join('scripts', name).replaceAll('\\', '/');
    issues.push(...findHardcodedScriptVersions(file, await readFile(file, 'utf8')));
  }
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('release version checks catch lockfile drift, README drift and hardcoded script literals', () => {
  const lockIssues = checkLockfileVersion('0.1.2', { version: '0.1.1', packages: { '': { version: '0.1.1' } } });
  assert.equal(lockIssues.length, 2);
  assert.match(lockIssues[0], /package-lock\.json.*0\.1\.1.*0\.1\.2/);

  const readmeIssues = checkReadmeVersion(
    'README.md',
    '<img src="https://img.shields.io/badge/version-0.1.1-245c49?style=flat" alt="版本 0.1.1">',
    '0.1.2',
    '版本',
  );
  assert.equal(readmeIssues.length, 2);
  assert.match(readmeIssues[0], /README\.md.*0\.1\.1.*0\.1\.2/);
  assert.match(readmeIssues[1], /README\.md.*版本 0\.1\.1.*版本 0\.1\.2/);

  const scriptIssues = findHardcodedScriptVersions('scripts/example-smoke.mjs', [
    "assert.equal(metadata.version, '0.1.1');",
    "assert.equal(await application.evaluate(({ app }) => app.getVersion()), '0.1.1');",
    "const report = { passed: true, version: '0.1.1' };",
    "supplements: [{ name: 'abstract-logging', version: '2.0.1', file: 'docs/licenses/abstract-logging-LICENSE.txt' }],",
  ].join('\n'));
  assert.equal(scriptIssues.length, 3);
  assert.match(scriptIssues[0], /scripts\/example-smoke\.mjs:1.*0\.1\.1.*package\.json/);
  assert.match(scriptIssues[1], /scripts\/example-smoke\.mjs:2.*0\.1\.1.*package\.json/);
  assert.match(scriptIssues[2], /scripts\/example-smoke\.mjs:3.*0\.1\.1.*package\.json/);
});
