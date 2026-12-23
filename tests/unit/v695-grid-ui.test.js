const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { APP_VERSION } = require('../../server/config/constants');

test('v6.9.6 version', () => assert.equal(APP_VERSION, '6.10.4'));

test('admin launcher is a clean grouped grid', () => {
  const html = read('web/public/index.html');
  const css = read('web/public/app.css');
  const js = read('web/public/app.js');
  assert.equal((html.match(/class="grid-group-label"/g) || []).length, 5);
  assert.equal((html.match(/class="app-tile"/g) || []).length, 15);
  assert.match(css, /\.icon-grid\{display:grid;grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*\.icon-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(js, /grid-group-label/);
});

test('customers store uses a clean product grid', () => {
  const css = read('web/public/store.css');
  assert.match(css, /\.catalog-grid\{grid-template-columns:repeat\(auto-fill,minmax\(220px,1fr\)\)/);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*\.catalog-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(read('web/public/store.html'), /store\.css\?v=6\.(?:9|10)\.[0-9]/);
});
