// Synthetic high-volume receipt data; no production records, credentials or network.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..'),origin='https://weihnachtsmarkt-backen.vercel.app',path='/mobile-releases/10.5.6-transition.3/';
const files=new Set(['index.html','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations-ui.txt','reservations.js','startup-checkpoint.js','style.css']);
const year=2026,key='wm_backen_v2',archive='wm_backen_year_2026',journal='wm_backen_journal_v1_2026';
const fixture={year,production:{cookie:2,horn:0,mixed:0},productionHistoryMigrated:true,purchaseEntries:[{id:'large-receipt',buyerKey:'neutral',total:3,receiptPhoto:'data:image/jpeg;base64,'+'A'.repeat(2430000)}]};
const raw=JSON.stringify(fixture);
test('near-full legacy storage: preserve both original copies in verified checkpoint and persist single journal before discarding duplicates',{timeout:60000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const mode of ['success','journal-failure','divergent']){
   const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:360,height:780},serviceWorkers:'block'});
   let remote={data:structuredClone(fixture),updated_at:'2026-12-02T16:00:00.000000+00:00'},writes=0,metadataReads=0;
   const workspace='00000000-0000-4000-8000-000000000001';
   await ctx.route('**/*',route=>{
    const u=new URL(route.request().url()),file=u.pathname.slice(path.length);
    if(u.hostname==='pefkhiqzsaraiomtdkwh.supabase.co'&&u.pathname==='/rest/v1/app_state'&&mode==='success'){
     const method=route.request().method(),headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,PATCH,OPTIONS'};
     if(method==='OPTIONS')return route.fulfill({status:204,headers});
     assert.equal(u.searchParams.get('workspace_id'),'eq.'+workspace);
     if(method==='GET'){
      const metadata=u.searchParams.get('select')==='updated_at';
      if(metadata)metadataReads++;
      return route.fulfill({headers,json:[metadata?{updated_at:remote.updated_at}:remote]});
     }
     if(method==='PATCH'){
      assert.equal(u.searchParams.get('updated_at'),'eq.'+remote.updated_at);
      remote=route.request().postDataJSON();writes++;
      return route.fulfill({headers,json:[{updated_at:remote.updated_at}]});
     }
    }
    if(u.origin!==origin||!u.pathname.startsWith(path)||!files.has(file))return route.abort();
    return route.fulfill({body:readFileSync(join(root,path.slice(1),file)),contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/plain'});
   });
   await ctx.addInitScript(({key,archive,journal,raw,mode,year})=>{
    if(localStorage.getItem('wm_test_seeded')===null){
     localStorage.setItem(key,raw);
     localStorage.setItem(archive,mode==='divergent'?raw.replace('"total":3','"total":4'):raw);
     localStorage.setItem('wm_backen_active_year',String(year));
     localStorage.setItem('wm_test_seeded','1');
    }
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
     if(this===localStorage){
      if(mode==='journal-failure'&&k===journal)throw new DOMException('Synthetic journal failure','QuotaExceededError');
      let size=k.length+String(v).length;
      for(let i=0;i<this.length;i++){const old=this.key(i);if(old!==k)size+=old.length+this.getItem(old).length}
      if(size>5000000)throw new DOMException('Synthetic 5 MB limit','QuotaExceededError');
     }
     return original.call(this,k,v);
    };
   },{key,archive,journal,raw,mode,year});
   const page=await ctx.newPage();await page.goto(origin+path+'index.html');
   await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   const result=await page.evaluate(async({key,archive,journal})=>({legacy:localStorage.getItem(key),archive:localStorage.getItem(archive),journal:localStorage.getItem(journal),snapshot:await WMStartupCheckpoint.exportCopy()}),{key,archive,journal});
   assert.equal(result.snapshot.storage[key],raw);
   if(mode==='success'){
    assert.equal(result.legacy,null);assert.equal(result.archive,null);
    assert.deepEqual(JSON.parse(result.journal),{state:fixture,pending:[],cloudImportPending:true});
    await page.reload();await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),journal),result.journal);
    await page.evaluate(w=>localStorage.setItem('wm_backen_workspace_id',w),workspace);
    await page.locator('[data-page="settings"]').tap();
    await page.locator('#syncNowBtn').tap();
    await page.locator('#syncLabel').filter({hasText:'Synchronisiert'}).waitFor();
    const confirmed=JSON.parse(await page.evaluate(k=>localStorage.getItem(k),journal));
    assert.equal(confirmed.cloudImportPending,false);assert.equal(confirmed.pending.length,0);
    assert.ok(confirmed.cloudRevision);
    assert.equal(confirmed.state.purchaseEntries[0].receiptPhoto,fixture.purchaseEntries[0].receiptPhoto);
    assert.equal(remote.data.purchaseEntries[0].receiptPhoto,fixture.purchaseEntries[0].receiptPhoto);
    const before=writes,reads=metadataReads;
    await page.locator('#syncNowBtn').tap();
    await page.waitForFunction(()=>document.querySelector('#syncLabel').textContent==='Synchronisiert');
    // Wait until the intercepted metadata request is completed before counting writes.
    for(let i=0;i<20&&metadataReads===reads;i++)await page.waitForTimeout(100);
    assert.ok(metadataReads>reads);assert.equal(writes,before,'confirmed clean sync does not reupload full receipts');
   }else if(mode==='journal-failure'){
    assert.equal(result.archive,raw);assert.equal(result.journal,null);
   }else{
    assert.equal(result.legacy,raw);assert.equal(result.archive,raw.replace('"total":3','"total":4'));assert.equal(result.journal,null);
   }
   await ctx.close();
  }
 }finally{await browser.close()}
});
