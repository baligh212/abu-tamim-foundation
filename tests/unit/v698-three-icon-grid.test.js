const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=p=>fs.readFileSync(path.join(root,p),'utf8');
test('v6.10.2 three-icon grid, window data grid, no sideways swipe',()=>{
 const css=rd('web/public/app.css'),store=rd('web/public/store.css'),js=rd('web/public/app.js'),html=rd('web/public/index.html');
 assert.match(css,/#view-console \.kpi-strip\{display:none\}/);
 assert.match(css,/\.icon-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)!important/);
 assert.match(css,/\.subtabs\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);gap:10px;overflow:visible/);
 assert.match(css,/\.subtab::before\{content:attr\(data-icon\)/);
 assert.match(js,/function decorateSubtabIcons/);assert.equal((html.match(/class="subtab/g)||[]).length>=59,true);
 assert.match(store,/\.cat-chips\{display:grid;grid-template-columns:repeat\(3/);
 assert.match(rd('server/config/constants.js'),/6\.10\.3/);
 assert.match(rd('android/app/build.gradle'),/versionCode 37/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 37/);
});
