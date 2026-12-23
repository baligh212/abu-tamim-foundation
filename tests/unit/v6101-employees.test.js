const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('v6.10.2 employees tile clear in admin grid with own window',()=>{
 const html=rd('web/public/index.html'),js=rd('web/public/app.js'),v68=rd('web/public/app-v68.js');
 assert.match(html,/class="app-tile" data-open="employees"/);
 assert.match(html,/<span class="tile-title">الموظفون<\/span>/);
 assert.match(html,/id="bdg-emp"/);
 assert.match(html,/id="mod-employees"/);
 for(const sub of ['emp-staff','emp-branches','emp-hr']){
   assert.match(html,new RegExp('data-subtab="'+sub+'"'));
   assert.match(html,new RegExp('data-subpane="'+sub+'"'));
 }
 assert.doesNotMatch(html,/data-subpane="sys-(st|hr|br)"/);
 assert.match(html,/id="form-staff"/);assert.match(html,/id="list-staff"/);assert.match(html,/id="list-branches"/);
 assert.match(js,/employees: '👥 الموظفون/);
 assert.match(js,/btn-staff-perms/);assert.match(js,/btn-staff-edit/);assert.match(js,/btn-staff-toggle/);
 assert.match(js,/ROLE_LABELS/);assert.match(js,/setBadge\('bdg-emp'/);
 assert.match(v68,/btn-staff-edit/);assert.match(v68,/m-st-branch/);assert.match(v68,/btn-staff-perms/);
 const tiles=[...html.matchAll(/class="app-tile" data-open="([a-z0-9]+)"/g)].map(m=>m[1]);
 assert.ok(tiles.length>=15,'tiles='+tiles.length);
 for(const t of tiles) assert.match(html,new RegExp('id="mod-'+t+'"'),'pane for '+t);
 assert.match(rd('server/config/constants.js'),/6\.10\.4/);
 assert.match(rd('android/app/build.gradle'),/versionCode 38/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 38/);
});
