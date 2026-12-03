'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {readFileSync}=require('node:fs');const {join}=require('node:path');
const {createHash}=require('node:crypto');const {createServer}=require('node:http');
const root=join(__dirname,'..'),prefix='/mobile-releases/10.6.0/';
const assets=['index.html','style.css','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations.js','reservations-ui.txt','startup-checkpoint.js','modernization/journal.js','modernization/delta-plan.js'];
const packageRoot=join(root,prefix.slice(1));
const manifest=JSON.parse(readFileSync(join(packageRoot,'asset-manifest.json'),'utf8'));
test('generated 10.6.0 package matches the source and all 12 advertised hashes',()=>{
 assert.equal(manifest.version,'10.6.0');
 assert.deepEqual(Object.keys(manifest.assets).sort(),[...assets].sort());
 for(const f of assets){const bytes=readFileSync(join(packageRoot,f));assert.deepEqual(bytes,readFileSync(join(root,f)),f);assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.assets[f],f)}
 assert.deepEqual(readFileSync(join(packageRoot,'service-worker.js')),readFileSync(join(root,'service-worker.js')));
});
test('AP8: verified static cache starts same release offline, preserves new IDB bookings; rejects a bad asset digest',{timeout:90000},async()=>{
 const browser=await chromium.launch();
 let bad=false;const server=createServer((req,res)=>{
   const u=new URL(req.url,'http://127.0.0.1'),file=u.pathname.slice(prefix.length);
   if(!u.pathname.startsWith(prefix)){res.writeHead(404);res.end();return}
   if(file==='asset-manifest.json'){
     const m=structuredClone(manifest);if(bad)m.assets['app1.txt']='0'.repeat(64);
     res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(m));return;
   }
   if(!assets.includes(file)&&file!=='service-worker.js'){res.writeHead(404);res.end();return}
   const mime=file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/plain';
   res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});res.end(readFileSync(join(packageRoot,file)));
 });
 try{
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const origin='http://127.0.0.1:'+server.address().port,url=origin+prefix+'index.html';
   const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:780}});
   const page=await ctx.newPage();await page.goto(url);await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
   const count=await page.evaluate(async()=>{const cache=await caches.open('wm-static-v1:'+location.origin+'/mobile-releases/10.6.0/');return (await cache.keys()).length});
   assert.equal(count,assets.length+1);
   await page.locator('[data-page="shop"]').tap();
   await page.locator('#fullShopList .shopitem [data-action="plus"]').first().tap();
   await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-journal-writing'));
   const record=await page.evaluate(()=>WMJournalBridge.read(new Date().getFullYear()));
   assert.equal(record.state.shopping[0].qty,1);
   await ctx.setOffline(true);
   await page.close(); // Discard the renderer and all in-memory state, not just reload.
   const restarted=await ctx.newPage();await restarted.goto(url);await restarted.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   assert.deepEqual(await restarted.evaluate(()=>WMJournalBridge.read(new Date().getFullYear())),record);
   await restarted.locator('[data-page="shop"]').tap();
   await restarted.locator('#fullShopList .shopitem [data-action="plus"]').first().tap();
   await restarted.waitForFunction(()=>!document.documentElement.hasAttribute('data-journal-writing'));
   assert.equal(await restarted.evaluate(()=>WMJournalBridge.read(new Date().getFullYear()).state.shopping[0].qty),2);
   await ctx.close();
   bad=true;const badCtx=await browser.newContext();const badPage=await badCtx.newPage();
   await badPage.goto(url);await badPage.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   await badPage.waitForFunction(async()=>{const regs=await navigator.serviceWorker.getRegistrations();return regs.some(r=>r.installing?.state==='redundant'||r.waiting?.state==='redundant')||document.getElementById('offlineBundleStatus').textContent.includes('nicht gesichert')},null,{timeout:10000}).catch(()=>{});
   assert.equal(await badPage.evaluate(()=>navigator.serviceWorker.controller),null);
   const completed=await badPage.evaluate(async()=>{const cache=await caches.open('wm-static-v1:'+location.origin+'/mobile-releases/10.6.0/');return !!await cache.match(location.origin+'/mobile-releases/10.6.0/asset-manifest.json')});
   assert.equal(completed,false);
   await badCtx.close();
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
});
