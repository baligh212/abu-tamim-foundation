const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('v6.10.2 every icon opens a window with its data (customers)',()=>{
 const html=rd('web/public/store.html'),js=rd('web/public/store.js'),css=rd('web/public/store.css');
 assert.match(html,/id="sf-win-overlay"/);assert.match(html,/id="sf-win-body"/);assert.match(html,/id="sf-win-title"/);
 for(const id of ['catalog-sec','cart-sec','verify-sec','services-sec','branches-sec']){
   assert.match(html,new RegExp('data-open="'+id+'"'));assert.match(js,new RegExp("'"+id+"'"));}
 assert.match(js,/appendChild\(p\)/);assert.match(js,/function closeWindow/);assert.match(js,/Escape/);
 assert.match(css,/\.sf-win-sheet/);assert.match(css,/body\.sf-win-open/);
});
test('v6.10.2 every icon opens a window with its data (admin)',()=>{
 const html=rd('web/public/index.html'),js=rd('web/public/app.js'),v694=rd('web/public/app-v694.js');
 const tiles=[...html.matchAll(/class="app-tile" data-open="([a-z0-9]+)"/g)].map(m=>m[1]);
 assert.ok(tiles.length>=13,'tiles='+tiles.length);
 for(const t of tiles) assert.match(html,new RegExp('id="mod-'+t+'"'),'pane for '+t);
 assert.match(html,/id="win-overlay"/);assert.match(js,/function openModule/);
 assert.match(html,/kpi-tile[^>]*data-open="accounting"/);assert.match(html,/kpi-tile[^>]*data-open="shifts"/);
 assert.match(v694,/openModule\('insights694'/);assert.doesNotMatch(v694,/openModal/);
 assert.match(rd('server/config/constants.js'),/6\.10\.3/);
 assert.match(rd('android/app/build.gradle'),/versionCode 37/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 37/);
});
