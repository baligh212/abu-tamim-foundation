'use strict';
const {test,before,after}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'at-cus-')); if(!process.env.DATABASE_URL)process.env.DATA_DIR=tmp;
process.env.JWT_SECRET=process.env.JWT_SECRET||'test-secret-phase4';
const db=require('../../server/db/client');const{runMigrations}=require('../../server/db/migrator');const{createApp}=require('../../server/app');
let server,base,admin;
async function req(m,p,b,t){const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b!==undefined?JSON.stringify(b):undefined});return{status:r.status,data:await r.json().catch(()=>({}))};}
before(async()=>{await runMigrations(db);await new Promise(r=>{server=http.createServer(createApp()).listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;r();});});});
after(async()=>{await new Promise(r=>server.close(r));await db.close();fs.rmSync(tmp,{recursive:true,force:true});});
test('phase4 customer file links service job, branch isolated',async()=>{
 admin=(await req('POST','/api/v1/auth/setup',{name:'مالك',username:'owner4',password:'OwnerPassword123'})).data.token;
 assert.ok(admin);
 const c=await req('POST','/api/v1/customers',{branch_id:'abutamim',name:'عميل تجريبي',phone:'770000000'},admin);
 assert.equal(c.status,201,JSON.stringify(c.data));
 const cid=c.data.customer.id;
 const bad=await req('POST','/api/v1/service-desk',{branch_id:'galaxy',kind:'hardware',customer_id:cid,customer_name:'عميل تجريبي',issue:'شاشة'},admin);
 assert.equal(bad.status,400);
 const job=await req('POST','/api/v1/service-desk',{branch_id:'abutamim',kind:'hardware',customer_id:cid,customer_name:'عميل تجريبي',customer_phone:'770000000',issue:'شاشة',estimate_currency:'YER',estimated_amount:1000},admin);
 assert.equal(job.status,201,JSON.stringify(job.data));
 const profile=await req('GET','/api/v1/customers/'+cid,undefined,admin);
 assert.equal(profile.status,200,JSON.stringify(profile.data));
 assert.equal(profile.data.service_jobs.length,1);
 assert.deepEqual(profile.data.totals_by_currency,{});
 const health=await req('GET','/api/health');
 assert.equal(health.data.phase,4);
});
