const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');
test('v6.10.5 every module pane lives inside win-body (no stray closing div)',()=>{
 const html=fs.readFileSync('web/public/index.html','utf8');
 let depth=0;const paneDepths={};let winBodyDepth=null;
 for(const m of html.matchAll(/<div\b[^>]*>|<\/div>/g)){
   const tag=m[0];
   if(tag.startsWith('</')){depth--;continue;}
   depth++;
   const id=(tag.match(/id="([^"]+)"/)||[])[1];
   if(id==='win-body')winBodyDepth=depth;
   if(id&&id.startsWith('mod-'))paneDepths[id]=depth;
 }
 assert.ok(winBodyDepth,'win-body exists');
 const ids=Object.keys(paneDepths);assert.ok(ids.length>=15,'all panes present: '+ids.length);
 for(const id of ids)assert.equal(paneDepths[id],winBodyDepth+1,id+' must be direct child of win-body');
 for(const id of ['mod-employees','mod-accounting','mod-storefront','mod-system'])assert.ok(paneDepths[id],id+' present');
 const app=fs.readFileSync('web/public/app.js','utf8');
 assert.match(app,/pane\.parentElement !== \$\('win-body'\)/);
 assert.match(app,/#win-overlay \.mod-pane/);
});
