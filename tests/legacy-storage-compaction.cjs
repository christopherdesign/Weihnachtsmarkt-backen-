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
   await ctx.route('**/*',route=>{
    const u=new URL(route.request().url()),file=u.pathname.slice(path.length);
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
   }else if(mode==='journal-failure'){
    assert.equal(result.archive,raw);assert.equal(result.journal,null);
   }else{
    assert.equal(result.legacy,raw);assert.equal(result.archive,raw.replace('"total":3','"total":4'));assert.equal(result.journal,null);
   }
   await ctx.close();
  }
 }finally{await browser.close()}
});
