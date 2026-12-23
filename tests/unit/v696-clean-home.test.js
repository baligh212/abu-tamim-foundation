const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const html=fs.readFileSync(path.join(root,'web/public/store.html'),'utf8');
const js=fs.readFileSync(path.join(root,'web/public/store.js'),'utf8');const css=fs.readFileSync(path.join(root,'web/public/store.css'),'utf8');
test('v6.9.6 clean icon home, data in panels',()=>{
 assert.match(html,/icon-grid/);assert.match(html,/data-open="catalog-sec"/);assert.match(html,/data-open="cart-sec"/);
 assert.match(html,/id="catalog-sec" class="card sf-panel hidden"/);assert.match(html,/id="cart-sec" class="card sf-panel hidden"/);
 assert.doesNotMatch(html,/hero-stats/);assert.match(js,/function openPanel/);assert.match(css,/\.icon-tile/);
 assert.match(fs.readFileSync(path.join(root,'server/config/constants.js'),'utf8'),/6\.(?:9|10)\.[0-9]/);
});
