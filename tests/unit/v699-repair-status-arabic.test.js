const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=p=>fs.readFileSync(path.join(root,p),'utf8');
test('v6.10.2 repair statuses Arabic labels, API values unchanged',()=>{
 const app=rd('web/public/app.js'),flow=rd('web/public/app-flow.js'),routes=rd('server/modules/repairs/repairs.routes.js'),quote=rd('web/public/quote.js');
 for(const [k,v] of Object.entries({received:'تم الاستلام',diagnosing:'قيد الفحص والتشخيص',awaiting_quote_approval:'بانتظار موافقة العميل على التسعيرة',approved:'تمت الموافقة على التسعيرة',in_progress:'قيد الإصلاح / البرمجة',waiting_parts:'بانتظار قطع غيار',quality_check:'فحص الجودة',ready:'جاهز للتسليم',delivered:'تم التسليم للعميل',rejected:'مرفوض من العميل',unrepairable:'غير قابل للإصلاح',abandoned:'جهاز مهجور',cancelled:'ملغى'})){
   assert.ok(app.includes(k+":'"+v+"'"),k);
 }
 assert.match(app,/repairStatusLabel\(t\.status, t\.status_label\)/);
 assert.match(flow,/Object\.keys\(stLabels\)/); assert.match(flow,/'<option value="' \+ s \+ '"/);
 assert.doesNotMatch(flow,/awaiting_quote_approval','approved'/);
 assert.match(routes,/status_label: REPAIR_STATUS_LABELS\[r\.status\]/);
 assert.match(quote,/بانتظار ردك على التسعيرة/);
 assert.match(rd('server/config/constants.js'),/6\.10\.3/);
 assert.match(rd('android/app/build.gradle'),/versionCode 37/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 37/);
});
