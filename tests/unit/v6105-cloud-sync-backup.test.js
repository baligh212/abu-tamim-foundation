const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'../..');const rd=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('v6.10.5 cloud sync and cloud backup enabled free',()=>{
 const mig=rd('server/db/migrations/012_v6105_cloud_sync_backup.sql');
 assert.match(mig,/CREATE TABLE IF NOT EXISTS backup_chunks/);
 assert.match(mig,/cloud_sync_enabled/);assert.match(mig,/cloud_backup_enabled/);assert.match(mig,/backup_auto_enabled/);
 const svc=rd('server/modules/backup/backup.service.js');
 assert.match(svc,/cloud_copy_guaranteed/);assert.match(svc,/INSERT INTO backup_chunks/);
 assert.match(svc,/SELECT data_b64 FROM backup_chunks/);
 assert.doesNotMatch(svc,/disk_only/);
 assert.match(svc,/runAutoBackupCheck/);assert.match(svc,/setTimeout/);
 const routes=rd('server/modules/sync/sync.routes.js');
 assert.match(routes,/\/status/);assert.match(routes,/cloud_sync_enabled/);assert.match(routes,/last_cloud_backup/);
 const off=rd('web/public/app-offline.js');
 assert.match(off,/المزامنة السحابية/);assert.match(off,/syncPush\(null, null\)\.then\(\(\) => syncPull/);
 assert.match(rd('server/config/constants.js'),/6\.10\.5/);
 assert.match(rd('android/app/build.gradle'),/versionCode 39/);
 assert.match(rd('android-customers/app/build.gradle'),/versionCode 39/);
});
