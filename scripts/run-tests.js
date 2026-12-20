'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const testsDir = path.join(root, 'tests');
const suites = [];

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.isFile() && e.name.endsWith('.test.js')) suites.push(full);
  }
})(testsDir);

suites.sort();
const failed = [];
for (const s of suites) {
  const rel = path.relative(root, s);
  console.log(`\n=== ${rel} ===`);
  const r = spawnSync(process.execPath, ['--test', s], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) failed.push(rel);
}
console.log(`\ntest — ${suites.length - failed.length}/${suites.length} suites passed`);
if (failed.length) {
  console.error('Failed suites:', failed.join(', '));
  process.exit(1);
}
