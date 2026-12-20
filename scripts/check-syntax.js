'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'data']);
const files = [];

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && skip.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.isFile() && /\.(?:js|cjs|mjs)$/.test(e.name)) files.push(full);
  }
})(root);

files.sort();
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) {
    failed++;
    console.error('✗', path.relative(root, f), (r.stderr || '').trim());
  }
}
console.log(`check:syntax — ${files.length - failed}/${files.length} files OK`);
if (failed) process.exit(1);
