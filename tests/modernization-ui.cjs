// All traffic intercepted. No real user data, no production requests.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..'),origin='https://wm-modern-test.example';
const files=new Set(['index.html','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations-ui.txt','reservations.js','startup-checkpoint.js','style.css','modernization/journal.js','modernization/delta-plan.js']);
test('AP6: all six sections fit narrow mobile screens; controls and status remain accessible',{timeout:90000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [320,360,390,412,480,650]){
   const height=780,ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width,height},serviceWorkers:'block'});
   await ctx.route('**/*',route=>{
    const u=new URL(route.request().url()),f=u.pathname==='/'?'index.html':u.pathname.slice(1);
    if(u.origin!==origin||!files.has(f))return route.abort();
    return route.fulfill({body:readFileSync(join(root,f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
   });
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   const tabs=await page.locator('.tabs [data-page]').evaluateAll(els=>els.map(e=>e.dataset.page));
   assert.equal(tabs.length,6);
   for(const name of tabs){
    await page.locator('.tabs [data-page="'+name+'"]').tap();
    assert.ok(await page.locator('#'+name+'.active').isVisible(),name+' active');
    const g=await page.evaluate(()=>{
     const nav=document.querySelector('.tabs').getBoundingClientRect(),status=document.querySelector('header .sync').getBoundingClientRect();
     return {w:innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,top:nav.top,bottom:nav.bottom,statusTop:status.top,statusBottom:status.bottom,h:innerHeight};
    });
    assert.ok(g.doc<=width+1&&g.body<=width+1,'horizontal overflow '+width+' '+name+' '+JSON.stringify(g));
    assert.ok(g.top>=0&&g.bottom<=height+1&&g.statusTop>=0&&g.statusBottom<=g.top+1,'status/navigation '+width+' '+name);
   }
   await page.locator('.tabs [data-page="shop"]').tap();
   assert.ok(await page.locator('#fullShopList .shopname').first().getAttribute('aria-label'));
   assert.equal(await page.locator('#fullShopList .cost').first().getAttribute('inputmode'),'decimal');
   assert.deepEqual(errors,[]);
   await ctx.close();
  }
 }finally{await browser.close()}
});
test('AP2: real Chromium IndexedDB preserves large legacy journal across reload and refuses stale revision',{timeout:45000},async()=>{
 const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.route('**/*',route=>route.request().url()===origin+'/'?route.fulfill({body:'<!doctype html><title>Isolated storage harness</title>',contentType:'text/html'}):route.abort());
  const page=await ctx.newPage();await page.goto(origin+'/');
  const source=readFileSync(join(root,'modernization/journal.js'),'utf8');
  await page.addScriptTag({content:source});
  const first=await page.evaluate(async()=>{
    const db=await WMJournal.open(indexedDB,'test-browser-journal');
    const state={year:2026,purchaseEntries:[{id:'p',receiptPhoto:'A'.repeat(2430000)}]};
    const raw=JSON.stringify(state);
    await db.importLegacy({'wm_backen_v2':raw,'wm_backen_year_2026':raw});
    const old=await db.read(2026);
    old.record.state.purchaseEntries[0].total=12.34;old.record.pending.push('offline');
    const saved=await db.commit(2026,old.record,old.revision);
    db.close();return {revision:saved.revision};
  });
  assert.equal(first.revision,2);
  await page.reload();await page.addScriptTag({content:source});
  const result=await page.evaluate(async()=>{
    const db=await WMJournal.open(indexedDB,'test-browser-journal');
    const saved=await db.read(2026);
    let stale=false;try{await db.commit(2026,saved.record,1)}catch(e){stale=e.message==='WM_STALE_LOCAL_REVISION'}
    const backup=await db.legacySnapshot();db.close();
    return {revision:saved.revision,pending:saved.record.pending,photo:saved.record.state.purchaseEntries[0].receiptPhoto.length,amount:saved.record.state.purchaseEntries[0].total,stale,original:JSON.parse(backup.wm_backen_v2).purchaseEntries[0].total??null};
  });
  assert.deepEqual(result,{revision:2,pending:['offline'],photo:2430000,amount:12.34,stale:true,original:null});
  await ctx.close();
 }finally{await browser.close()}
});

test('AP2 integrated app: migrated large receipt, shopping booking, reload, year change and stale legacy recovery',{timeout:60000},async()=>{
 const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:780},serviceWorkers:'block'});
  const year=new Date().getFullYear(),prev=year-1,key='wm_backen_year_'+year;
  const raw=JSON.stringify({year,production:{cookie:2,horn:0,mixed:0},purchaseEntries:[{id:'p',receiptPhoto:'data:image/jpeg;base64,'+'A'.repeat(2430000),total:4}],shopping:[{id:'mehl',name:'Mehl',qty:1,unitPrice:3,cost:3,done:false}]});
  await ctx.addInitScript(({year,prev,key,raw})=>{
    if(!localStorage.getItem('wm_synthetic_seeded')){
      localStorage.setItem(key,raw);
      localStorage.setItem('wm_backen_active_year',String(year));
      localStorage.setItem('wm_backen_journal_v1_'+prev,JSON.stringify({state:{year:prev,purchaseEntries:[{id:'older',total:7}]},pending:['old-offline'],details:{'old-offline':{at:'2025-11-01'}}}));
      localStorage.setItem('wm_synthetic_seeded','1');
    }
    window.AndroidBridge={getNativeVersion:()=>10600,saveJson:(filename,json)=>{window.savedExport=JSON.parse(json)}};
  },{year,prev,key,raw});
  await ctx.route('**/*',route=>{
    const u=new URL(route.request().url()),f=u.pathname==='/'?'index.html':u.pathname.slice(1);
    if(u.origin!==origin||!files.has(f))return route.abort();
    return route.fulfill({body:readFileSync(join(root,f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
  });
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const idle=()=>page.waitForFunction(()=>!document.documentElement.hasAttribute('data-journal-writing'));
  await page.goto(origin+'/');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
  await page.locator('[data-page="shop"]').tap();
  const first=page.locator('#fullShopList .shopitem').first();
  await first.locator('[data-action="plus"]').tap();await idle();
  assert.equal(await first.locator('.count').textContent(),'2');
  await first.locator('[data-action="done"]').check();await idle();
  await page.locator('#savePurchase').tap();await idle();
  await page.locator('#purchaseSaveStatus').filter({hasText:'lokal gespeichert'}).waitFor();
  const records=await page.evaluate(y=>WMJournalBridge.read(y),year);
  assert.equal(records.state.purchaseEntries.length,2);
  assert.equal(records.state.purchaseEntries[0].receiptPhoto.length,2430023);
  assert.equal(records.state.purchaseEntries[1].total,6);
  assert.ok(records.pending.length>=3);
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),raw);
  await page.reload();await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(y=>WMJournalBridge.read(y),year),records);
  await page.locator('[data-page="settings"]').tap();
  await page.locator('#activeYearSelect').selectOption(String(prev));await idle();
  await page.waitForFunction(y=>document.getElementById('activeYearSelect').value===String(y),prev);
  await page.locator('#exportDeviceBtn').tap();
  await page.waitForFunction(()=>!!window.savedExport);
  const exported=await page.evaluate(()=>window.savedExport);
  assert.equal(JSON.parse(exported.storage['wm_backen_journal_v1_'+year]).state.purchaseEntries.length,2);
  assert.deepEqual(JSON.parse(exported.storage['wm_backen_journal_v1_'+prev]).pending,['old-offline']);
  assert.ok(!Object.hasOwn(exported.storage,key),'stale legacy archive excluded from current export');
  assert.deepEqual(errors,[]);
  // An old version writing to the original archive must not replace the new journal.
  await page.evaluate(k=>localStorage.setItem(k,localStorage.getItem(k)+' '),key);
  await page.reload();
  await page.locator('#updateSafetyMessage').filter({hasText:'Journal konnte nicht sicher geöffnet'}).waitFor();
  assert.equal(await page.locator('#previousRelease').isVisible(),false);
  await page.getByText('Aktuelles IndexedDB-Journal exportieren',{exact:true}).click();
  await page.waitForFunction(()=>window.savedExport?.format==='wm-indexeddb-journal-v2');
  const recovered=await page.evaluate(y=>window.savedExport.years.find(r=>r.year===y).record,year);
  assert.deepEqual(recovered,records);
  await ctx.close();
 }finally{await browser.close()}
});

test('AP2 recovery: real Chromium transaction restores complete exported years into separate empty database',{timeout:45000},async()=>{
 const browser=await chromium.launch();
 try{
   const ctx=await browser.newContext({serviceWorkers:'block'});
   await ctx.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated recovery</title>'}));
   const page=await ctx.newPage();await page.goto(origin+'/');
   await page.addScriptTag({content:readFileSync(join(root,'modernization/journal.js'),'utf8')});
   const result=await page.evaluate(async()=>{
     const source=await WMJournal.open(indexedDB,'recovery-source'),target=await WMJournal.open(indexedDB,'recovery-target');
     const archive={'wm_backen_year_2025':JSON.stringify({year:2025,purchaseEntries:[{id:'old',receiptPhoto:'A'.repeat(2430000)}]})};
     await source.importLegacy(archive);
     await source.commit(2026,{state:{year:2026,purchaseEntries:[{id:'new',total:7}]},pending:['new'],details:{new:{at:'2026-12-02'}}},0);
     const bundle={format:'wm-indexeddb-journal-v2',exportedAt:new Date().toISOString(),years:await source.list(),legacySource:await source.legacySnapshot()};
     const restored=await target.restoreEmpty(bundle);
     let overwriteBlocked=false;try{await target.restoreEmpty(bundle)}catch(e){overwriteBlocked=e.message==='WM_RECOVERY_TARGET_NOT_EMPTY'}
     target.close();const reopened=await WMJournal.open(indexedDB,'recovery-target');
     const years=await reopened.list(),match=JSON.stringify(years)===JSON.stringify(bundle.years),legacyMatch=JSON.stringify(await reopened.legacySnapshot())===JSON.stringify(archive);
     const sourceUnchanged=JSON.stringify(await source.list())===JSON.stringify(bundle.years);
     const photo=years[0].record.state.purchaseEntries[0].receiptPhoto.length;
     reopened.close();source.close();
     return {restored,overwriteBlocked,match,legacyMatch,sourceUnchanged,photo};
   });
   assert.deepEqual(result,{restored:{restored:2,pending:1},overwriteBlocked:true,match:true,legacyMatch:true,sourceUnchanged:true,photo:2430000});
   await ctx.close();
 }finally{await browser.close()}
});

test('native preflight rejects old wrapper before any storage migration or booking startup',{timeout:45000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const nativeVersion of [null,10501]){
   const ctx=await browser.newContext({serviceWorkers:'block'});
   await ctx.addInitScript(v=>{
     window.AndroidBridge=v===null?{}:{getNativeVersion:()=>v};
     if(!localStorage.getItem('wm_backen_year_2026'))localStorage.setItem('wm_backen_year_2026',JSON.stringify({year:2026,production:{cookie:2}}));
   },nativeVersion);
   await ctx.route('**/*',route=>{
     const u=new URL(route.request().url()),f=u.pathname==='/'?'index.html':u.pathname.slice(1);
     if(u.origin!==origin||!files.has(f))return route.abort();
     return route.fulfill({body:readFileSync(join(root,f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
   });
   const page=await ctx.newPage();await page.goto(origin+'/');
   await page.locator('#updateSafetyMessage').filter({hasText:'sicheren Android-App-Unterbau'}).waitFor();
   assert.equal(await page.locator('.tabs').isVisible(),false);
   const state=await page.evaluate(async()=>({bridge:!!window.WMJournalBridge,databases:(await indexedDB.databases()).map(x=>x.name),keys:Object.keys(localStorage).sort(),raw:localStorage.getItem('wm_backen_year_2026')}));
   assert.deepEqual(state,{bridge:false,databases:[],keys:['wm_backen_year_2026'],raw:JSON.stringify({year:2026,production:{cookie:2}})});
   await ctx.close();
  }
 }finally{await browser.close()}
});
