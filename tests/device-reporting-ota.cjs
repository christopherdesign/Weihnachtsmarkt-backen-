'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const root=join(__dirname,'..'),origin='https://weihnachtsmarkt-backen.vercel.app',prefix='/mobile-releases/10.5.6-transition.4/',previous='/mobile-releases/10.5.6-transition.3/';
const workspace='00000000-0000-4000-8000-000000000001',user='10000000-0000-4000-8000-000000000001';
const year=new Date().getFullYear(),stamp='2026-12-01T10:00:00.000000+00:00';
const state={year,production:{cookie:2,horn:0,mixed:0},purchaseEntries:[{id:'p',total:3,receiptPhoto:'data:image/jpeg;base64,'+'A'.repeat(2430000)}],saleEntries:[],reservations:[]};
const record={state,pending:[],cloudRevision:stamp,cloudWorkspaceId:workspace,cloudImportPending:false};
const key='wm_backen_journal_v1_'+year,session={userId:user,accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:Date.now()+3600000};
const files=['index.html','style.css','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations.js','reservations-ui.txt','startup-checkpoint.js'];
test('AP11 compatible OTA reports only authenticated metadata, retains existing journal and keeps reservations locked',{timeout:60000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const approved of [true,false]){
   const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:780},serviceWorkers:'block'});
   const reports=[],network=[],bookings=[];
   await ctx.addInitScript(({key,record,year,session,workspace})=>{
     if(!localStorage.getItem('wm_synthetic_seeded')){
       localStorage.setItem(key,JSON.stringify(record));localStorage.setItem('wm_backen_active_year',String(year));localStorage.setItem('wm_backen_workspace_id',workspace);
       localStorage.setItem('wm_device_auth_session_v1',JSON.stringify(session));localStorage.setItem('wm_backen_device_diagnostics_v1',JSON.stringify({name:'Testgerät',family:'family1',lastConfirmedAt:'2026-12-01T10:00:00Z'}));localStorage.setItem('wm_synthetic_seeded','1');
     }
     window.AndroidBridge={};
   },{key,record,year,session,workspace});
   await ctx.route('**/*',async route=>{
     const u=new URL(route.request().url()),method=route.request().method();
     if(u.origin===origin){
       const base=u.pathname.startsWith(prefix)?prefix:u.pathname.startsWith(previous)?previous:null;
       if(!base)return route.abort();
       const f=u.pathname.slice(base.length);if(!files.includes(f))return route.abort();
       return route.fulfill({body:readFileSync(join(root,base.slice(1),f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
     }
     if(u.hostname!=='pefkhiqzsaraiomtdkwh.supabase.co')return route.abort();
     const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS'};
     if(method==='OPTIONS')return route.fulfill({status:204,headers});
     network.push([method,u.pathname]);
     let data;
     if(u.pathname.endsWith('/wm_workspace_members'))data=approved?[{workspace_id:workspace,user_id:user}]:[];
     else if(u.pathname.endsWith('/app_state')){
       if(method!=='GET')bookings.push(method);
       data=u.searchParams.get('select')==='updated_at'?[{updated_at:stamp}]:[{data:state,updated_at:stamp}];
     }else if(u.pathname.endsWith('/wm_device_status')){
       assert.equal(approved,true);assert.equal(route.request().headers().authorization,'Bearer synthetic-access');
       if(method==='GET')data=reports.length?[{...reports.at(-1),device_id:reports[0].device_id,user_id:user}]:[];
       else{reports.push(route.request().postDataJSON());return route.fulfill({status:204,headers})}
     }else return route.abort();
     return route.fulfill({json:data,headers});
   });
   const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+previous+'index.html');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   await page.locator('#syncLabel').filter({hasText:'Synchronisiert'}).waitFor();
   const before=await page.evaluate(k=>localStorage.getItem(k),key);
   await page.goto(origin+prefix+'index.html');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   await page.locator('#syncLabel').filter({hasText:'Synchronisiert'}).waitFor();
   await page.locator('[data-page="settings"]').tap();
   await page.locator('#reportDeviceBtn').tap();
   await page.waitForFunction(()=>!!document.getElementById('deviceReportResult').textContent);
   if(approved){
     assert.equal(reports.length,1);const report=reports[0];
     assert.equal(report.app_version,'10.5.6-transition.4');assert.equal(report.pending_count,0);
     assert.equal(report.conflict_count,0);assert.ok(report.confirmed_sync_at);
     assert.deepEqual(Object.keys(report).sort(),['app_version','confirmed_sync_at','conflict_count','device_id','display_name','family_key','pending_count','user_id','workspace_id'].sort());
     await page.locator('#refreshDeviceReports').tap();
     await page.locator('#deviceReports').filter({hasText:'Testgerät'}).waitFor();
     await page.locator('#reportDeviceBtn').tap();
     await page.locator('#deviceReportResult').filter({hasText:'unverändert'}).waitFor();
     assert.equal(reports.length,1);
   }else{
     assert.equal(reports.length,0);
     await page.locator('#deviceReportResult').filter({hasText:'Freigabe prüfen'}).waitFor();
   }
   assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),before);
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('wm_device_auth_session_v1')).userId),user);
   const checkpoint=await page.evaluate(()=>WMStartupCheckpoint.exportCopy());assert.equal(checkpoint.storage[key],before);assert.ok(!Object.hasOwn(checkpoint.storage,'wm_device_auth_session_v1'));
   assert.deepEqual(bookings,[]);assert.deepEqual(errors,[]);
   await page.locator('[data-page="sales"]').tap();assert.equal(await page.locator('#reserveCreate').isVisible(),false);
   await ctx.close();
  }
 }finally{await browser.close()}
});
