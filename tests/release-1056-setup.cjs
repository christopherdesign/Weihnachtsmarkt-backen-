// Isolated browser smoke test for the temporary same-origin enrollment update.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..'),host='https://weihnachtsmarkt-backen.vercel.app';
const base='/mobile-releases/10.5.5/',setup='/mobile-releases/10.5.6-setup/';
const allowed=new Set(['index.html','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','style.css','startup-checkpoint.js','setup-device.js']);
const uid='10000000-0000-4000-8000-000000000001';
const year=new Date().getFullYear(),key='wm_backen_v2';
const fixture=JSON.stringify({year,production:{cookie:2,horn:0,mixed:0},purchaseEntries:[{id:'offline',total:3,receiptPhoto:'synthetic-photo'}]});
test('enrollment release reuses immutable prior app; verifies checkpoint and excludes auth tokens', {timeout:45000}, async()=>{
 const browser=await chromium.launch();
 try{
  const manifest=JSON.parse(readFileSync(join(root,'mobile-release.json'),'utf8'));
  assert.equal(manifest.path,setup+'index.html');assert.equal(manifest.nativeVersion,10501);
  const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:820},serviceWorkers:'block'});
  let signups=0,memberReads=0;
  await ctx.route('**/*',async route=>{
   const u=new URL(route.request().url()),path=u.pathname;
   if(u.origin===host&&(path.startsWith(base)||path.startsWith(setup))){
    const file=path.split('/').at(-1);if(!allowed.has(file))return route.abort();
    return route.fulfill({body:readFileSync(join(root,path.slice(1))),contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/plain'});
   }
   if(u.hostname==='pefkhiqzsaraiomtdkwh.supabase.co'){
    const headers={'access-control-allow-origin':host,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(path==='/auth/v1/signup'){signups++;return route.fulfill({headers,json:{user:{id:uid},access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600}})}
    if(path==='/rest/v1/wm_workspace_members'){memberReads++;return route.fulfill({headers,json:[]})}
   }
   return route.abort(); // Includes all legacy synchronization; no live traffic.
  });
  await ctx.addInitScript(({key,fixture,year})=>{
   window.AndroidBridge={saveJson:(name,json)=>{window.savedExport=JSON.parse(json)}};
   if(localStorage.getItem(key)===null){localStorage.setItem(key,fixture);localStorage.setItem('wm_backen_year_'+year,fixture)}
  },{key,fixture,year});
  const page=await ctx.newPage();page.setDefaultTimeout(12000);
  await page.goto(host+setup+'index.html');
  await page.locator('#setupRegister:enabled').waitFor({state:'attached'});
  assert.equal(signups,0);
  const checkpoint=await page.evaluate(()=>window.WMStartupCheckpoint.exportCopy());
  assert.equal(checkpoint.storage[key],fixture);
  await page.locator('[data-page="settings"]').click();
  await page.locator('#setupRegister').click();
  await page.locator('#setupApprovalId').filter({hasText:uid}).waitFor();
  assert.equal(signups,1);assert.equal(memberReads,1);
  await page.locator('#setupCurrentExport').click();
  const exported=await page.evaluate(()=>window.savedExport);
  assert.ok(exported.storage[key]);assert.ok(!JSON.stringify(exported).includes('synthetic-refresh'));assert.ok(!JSON.stringify(exported).includes('synthetic-access'));
  await page.reload();await page.locator('#setupRegister:enabled').waitFor({state:'attached'});
  assert.equal(signups,1,'no new account on app reopen');
  await page.locator('[data-page="settings"]').click();
  await page.locator('#setupCheckpointExport').click();
  await page.waitForFunction(()=>window.savedExport?.format==='wm-update-checkpoint-v1');
  assert.equal((await page.evaluate(()=>window.savedExport)).storage[key],fixture);
  await ctx.close();
 }finally{await browser.close()}
});
test('checkpoint storage failure keeps the original app usable but blocks device enrollment', {timeout:30000}, async()=>{
 const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!==host||(!u.pathname.startsWith(base)&&!u.pathname.startsWith(setup)))return route.abort();
   const file=u.pathname.split('/').at(-1);if(!allowed.has(file))return route.abort();
   return route.fulfill({body:readFileSync(join(root,u.pathname.slice(1))),contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/plain'});
  });
  await ctx.addInitScript(()=>{indexedDB.open=()=>{throw Error('synthetic storage failure')}});
  const page=await ctx.newPage();await page.goto(host+setup+'index.html');
  await page.locator('#setupCurrentExport:enabled').waitFor({state:'attached'});
  assert.equal(await page.locator('#setupRegister').isDisabled(),true);
  assert.match(await page.locator('#setupStatus').textContent(),/Sicherung nicht bestätigt/);
 }finally{await browser.close()}
});
