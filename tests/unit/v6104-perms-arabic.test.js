const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=(p)=>fs.readFileSync(path.join(root,p),'utf8');
const {MODULES,ACTIONS,MODULE_LABELS,ACTION_LABELS,buildPermMap}=require('../../server/config/constants');
test('v6.10.4 all permissions toggle and arabic labels',()=>{
 for(const m of MODULES) assert.match(MODULE_LABELS[m],/[\u0600-\u06FF]/,'module label '+m);
 for(const a of ACTIONS) assert.match(ACTION_LABELS[a],/[\u0600-\u06FF]/,'action label '+a);
 const all=buildPermMap('*'); assert.ok(Object.values(all).every(Boolean),'all perms on');
 const v68=rd('web/public/app-v68.js');
 assert.match(v68,/تفعيل جميع الأدوار والصلاحيات للموظف/);
 assert.match(v68,/id="m-perm-all"/);assert.match(v68,/m-perm-all-on/);assert.match(v68,/m-perm-mod-all/);
 assert.match(v68,/MOD_AR\[m\]/);assert.match(v68,/ACT_AR\[a\]/);
 assert.doesNotMatch(v68,/'<b>' \+ esc\(m\) \+ '<\/b>'/);
 const html=rd('web/public/index.html');
 assert.doesNotMatch(html,/<option value="create">create<\/option>/);
 assert.doesNotMatch(html,/العملاء CRM|نظام ERP|بوابة الإدارة ERP/);
 assert.match(rd('server/config/constants.js'),/6\.10\.4/);
 assert.match(rd('android/app/build.gradle'),/versionCode 38/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 38/);
});
