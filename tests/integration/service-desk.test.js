'use strict';
const {test,before,after}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'at-svc-')); if(!process.env.DATABASE_URL)process.env.DATA_DIR=tmp;
process.env.JWT_SECRET='test-secret-service-desk';
const db=require('../../server/db/client');const{runMigrations}=require('../../server/db/migrator');const{createApp}=require('../../server/app');
let server,base,admin,tech,galTech;
async function req(m,p,b,t){const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b!==undefined?JSON.stringify(b):undefined});return{status:r.status,data:await r.json().catch(()=>({}))};}
before(async()=>{await runMigrations(db);await new Promise(r=>{server=http.createServer(createApp()).listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;r();});});});
after(async()=>{await new Promise(r=>server.close(r));await db.close();fs.rmSync(tmp,{recursive:true,force:true});});
test('service desk: consent gate, lifecycle, branch isolation',async()=>{
 admin=(await req('POST','/api/v1/auth/setup',{name:'مالك',username:'owner',password:'OwnerPassword123'})).data.token;
 await req('POST','/api/v1/staff',{name:'فني',username:'tech1',password:'Password123',branch_id:'abutamim',role:'technician'},admin);
 await req('POST','/api/v1/staff',{name:'فني2',username:'tech2',password:'Password123',branch_id:'galaxy',role:'technician'},admin);
 tech=(await req('POST','/api/v1/auth/login',{username:'tech1',password:'Password123'})).data.token;
 galTech=(await req('POST','/api/v1/auth/login',{username:'tech2',password:'Password123'})).data.token;
 assert.equal((await req('POST','/api/v1/service-desk',{branch_id:'abutamim',kind:'software',customer_name:'عميل',issue:'برمجة'},tech)).status,400);
 const c=await req('POST','/api/v1/service-desk',{branch_id:'abutamim',kind:'software',customer_name:'عميل',issue:'برمجة',ownership_proof:true,customer_consent:true,backup_choice:'backup',data_loss_ack:true},tech);
 assert.equal(c.status,201);const id=c.data.job.id;
 assert.equal((await req('GET','/api/v1/service-desk/'+id,undefined,galTech)).status,403);
 assert.equal((await req('PATCH','/api/v1/service-desk/'+id+'/status',{status:'delivered'},tech)).status,409);
 for(const s of ['diagnosing','awaiting_approval','in_progress','quality_check','ready','delivered'])
   assert.equal((await req('PATCH','/api/v1/service-desk/'+id+'/status',{status:s},tech)).status,200,s);
 const d=await req('GET','/api/v1/service-desk/'+id,undefined,tech);
 assert.equal(d.data.job.status,'delivered');assert.equal(d.data.events.length,7);
 const branches=await req('GET','/api/v1/branches',undefined,admin);
 assert.ok(branches.data.branches.every(b=>!b.hours));
});
