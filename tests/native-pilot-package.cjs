'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const {readFileSync}=require('node:fs');const {join}=require('node:path');const {createHash}=require('node:crypto');
const root=join(__dirname,'..'),prefix='/mobile-releases/10.6.0/',pkg=join(root,prefix.slice(1));
const manifest=JSON.parse(readFileSync(join(pkg,'asset-manifest.json'),'utf8'));
const legacy=JSON.parse(readFileSync(join(root,'mobile-release.json'),'utf8'));
const native=JSON.parse(readFileSync(join(root,'mobile-release-v2.json'),'utf8'));
test('Separate native channel and 12 asset hashes; legacy Delta 1 unaffected',()=>{
 assert.equal(legacy.version,'10.5.6-transition.5');assert.equal(legacy.nativeVersion,10501);
 assert.deepEqual(native,{version:'10.6.0',path:prefix+'index.html',nativeVersion:10600,apkPath:'',apkSha256:''});
 assert.equal(Object.keys(manifest.assets).length,12);
 for(const [f,h] of Object.entries(manifest.assets))assert.equal(createHash('sha256').update(readFileSync(join(pkg,f))).digest('hex'),h,f);
 const metadata=JSON.parse(readFileSync(join(pkg,'pilot-metadata.json'),'utf8'));
 assert.equal(createHash('sha256').update(readFileSync(join(pkg,'service-worker.js'))).digest('hex'),metadata.serviceWorkerSha256);
});
test('Production browser and old wrapper cannot migrate; preview and compatible wrapper can open isolated journal',{timeout:90000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const [origin,mode] of [['https://weihnachtsmarkt-backen.vercel.app','browser'],['https://weihnachtsmarkt-backen.vercel.app','old'],['https://wm-release-pilot.example','preview'],['https://wm-release-pilot.example','new']]){
   const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:780}});
   await ctx.addInitScript(mode=>{if(mode==='old')window.AndroidBridge={getNativeVersion:()=>10501};if(mode==='new')window.AndroidBridge={getNativeVersion:()=>10600};if(!localStorage.getItem('wm_backen_year_2026'))localStorage.setItem('wm_backen_year_2026',JSON.stringify({year:2026,production:{cookie:2}}));},mode);
   const external=[];
   await ctx.route('**/*',route=>{
     const u=new URL(route.request().url()),f=u.pathname.slice(prefix.length);
     if(u.origin!==origin){external.push(u.origin);return route.abort()}
     if(!u.pathname.startsWith(prefix)||!Object.hasOwn(manifest.assets,f))return route.abort();
     return route.fulfill({body:readFileSync(join(pkg,f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
   });
   const page=await ctx.newPage();await page.goto(origin+prefix+'index.html');
   if(mode==='browser'||mode==='old'){
     await page.locator('#updateSafetyMessage').filter({hasText:mode==='browser'?'keine Daten übernommen':'sicheren Android-App-Unterbau'}).waitFor();
     assert.equal(await page.locator('.tabs').isVisible(),false);
     assert.deepEqual(await page.evaluate(async()=>({bridge:!!window.WMJournalBridge,databases:(await indexedDB.databases()).map(x=>x.name),keys:Object.keys(localStorage).sort()})),{bridge:false,databases:[],keys:['wm_backen_year_2026']});
   }else{
     await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
     assert.ok(await page.locator('.tabs').isVisible());
     assert.equal(await page.evaluate(()=>WMJournalBridge.read(2026).state.production.cookie),2);
   }
   assert.deepEqual(external,[]);await ctx.close();
  }
 }finally{await browser.close()}
});
