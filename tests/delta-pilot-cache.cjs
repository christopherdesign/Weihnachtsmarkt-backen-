'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const root=join(__dirname,'..'),origin='https://wm-cache-test.example';
test('real IndexedDB disposable cache: reload, checksum validation, account isolation, expiry and unavailable storage',{timeout:45000},async()=>{
 const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({serviceWorkers:'block'});await ctx.route('**/*',route=>route.fulfill({body:'<!doctype html><title>Cache test</title>',contentType:'text/html'}));
  const page=await ctx.newPage();await page.goto(origin+'/');
  const source=readFileSync(join(root,'cloud-baseline.js'),'utf8');await page.addScriptTag({content:source});
  const first=await page.evaluate(async()=>{
    const cache=WMCloudBaseline.create({indexedDB,crypto});
    return cache.remember('w','u',2026,{updated_at:'2026-12-01T10:00:00Z',data:{year:2026,purchaseEntries:[{id:'p',receiptPhoto:'A'.repeat(2430000)}]}});
  });assert.equal(first,true);
  await page.reload();await page.addScriptTag({content:source});
  const result=await page.evaluate(async()=>{
    const cache=WMCloudBaseline.create({indexedDB,crypto});
    const row=await cache.read('w','u',2026),other=await cache.read('w','other',2026),expired=await WMCloudBaseline.create({indexedDB,crypto,now:()=>Date.now()+8*86400000}).read('w','u',2026);
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wm-cloud-baseline-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
    await new Promise((resolve,reject)=>{const tx=db.transaction('baseline','readwrite'),s=tx.objectStore('baseline'),k=JSON.stringify(['w','u',2026]),r=s.get(k);r.onsuccess=()=>s.put({...r.result,raw:'{"year":2026}'},k);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
    const corrupt=await cache.read('w','u',2026),unavailable=await WMCloudBaseline.create({indexedDB:null,crypto}).read('w','u',2026);
    return {photo:row.data.purchaseEntries[0].receiptPhoto.length,other,expired,corrupt,unavailable};
  });
  assert.deepEqual(result,{photo:2430000,other:null,expired:null,corrupt:null,unavailable:null});await ctx.close();
 }finally{await browser.close()}
});
