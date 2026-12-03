'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const {plan}=require('../mobile-releases/10.5.6-transition.5/delta-plan.js');
const {createHash}=require('node:crypto');
// Pin the verified immutable production package from main 1a43636, not the evolving 10.6.0 root.
const releaseBlobs={
  "app1.txt": "00f0aaf3972195e884c3028ff4d44ec40be4a6db",
  "app2.txt": "b0b175b882dd8a9af650a635c31b057275e61018",
  "app3.txt": "e0c840eb173aa125fb7728d0c869adfc8081f9cb",
  "app4.txt": "4c04560eeeb1ec5cb1619eb5a3ec37af165fdc31",
  "app5.txt": "8904b2214b3842526edfc39d215835e1273ae428",
  "cloud-baseline.js": "777cf06024363cccdc758d80e88e16dc32071f05",
  "delta-plan.js": "438a665fd204e15efd923077719c52e65f58f9d3",
  "index.html": "3391600d8e905b8eb3441644e991542e349c31d4",
  "reservations-ui.txt": "f535925f8d9fadf7f7a6874199c3225b8f0776e9",
  "reservations.js": "85d8a40f946347498caa923e9d1eaf8c36374e37",
  "startup-checkpoint.js": "b488a42d3ded04e14cc9f6556d7c65ab329db217",
  "style.css": "b2817c44da6626bfb118038cda9dd356f392e4df"
};
const root=join(__dirname,'..'),origin='https://weihnachtsmarkt-backen.vercel.app',prefix='/mobile-releases/10.5.6-transition.5/',previous='/mobile-releases/10.5.6-transition.4/';
const workspace='00000000-0000-4000-8000-000000000001',user='10000000-0000-4000-8000-000000000001';
const year=new Date().getFullYear(),r1='2026-12-01T10:00:00.000001+00:00',r2='2026-12-01T10:00:00.000002+00:00',r3='2026-12-01T10:00:00.000003+00:00';
const initial={year,production:{cookie:2,horn:0,mixed:0},purchaseEntries:[{id:'p',buyerKey:'neutral',total:3,receiptPhoto:'data:image/jpeg;base64,'+'A'.repeat(2430000),_updatedAt:r1}],saleEntries:[],reservations:[]};
const record={state:initial,pending:[],cloudRevision:r1,cloudWorkspaceId:workspace,cloudImportPending:false};
const key='wm_backen_journal_v1_'+year,session={userId:user,accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:Date.now()+3600000};
const files=['index.html','style.css','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations.js','reservations-ui.txt','startup-checkpoint.js','delta-plan.js','cloud-baseline.js'];
test('packaged Delta 1 OTA preserves old journal, receives delta on approved phone and full snapshot on unapproved phone',{timeout:90000},async()=>{
 assert.deepEqual(Object.keys(releaseBlobs).sort(),[...files].sort());
 for(const file of files){const bytes=readFileSync(join(root,prefix.slice(1),file));const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');assert.equal(actual,releaseBlobs[file],file)}
 const browser=await chromium.launch();
 try{
  for(const approved of [true,false]){
   let remote=structuredClone(initial),stamp=r1,steps=[],requests=[];
   const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:780},serviceWorkers:'block'});
   await ctx.addInitScript(({key,record,year,session,workspace})=>{
     if(!localStorage.getItem('wm_synthetic_seeded')){
       localStorage.setItem(key,JSON.stringify(record));localStorage.setItem('wm_backen_active_year',String(year));localStorage.setItem('wm_backen_workspace_id',workspace);
       localStorage.setItem('wm_device_auth_session_v1',JSON.stringify(session));localStorage.setItem('wm_synthetic_seeded','1');
     }
     window.AndroidBridge={};
   },{key,record,year,session,workspace});
   function change(total,to){const next={...remote,purchaseEntries:[{...remote.purchaseEntries[0],total,_updatedAt:to}]};steps.push({from:stamp,to,patch:plan(remote,next,stamp).payload});remote=next;stamp=to}
   await ctx.route('**/*',async route=>{
     const u=new URL(route.request().url()),method=route.request().method();
     if(u.origin===origin){
       const base=u.pathname.startsWith(prefix)?prefix:u.pathname.startsWith(previous)?previous:null;if(!base)return route.abort();
       const f=u.pathname.slice(base.length);if(!files.includes(f))return route.abort();
       return route.fulfill({body:readFileSync(join(root,base.slice(1),f)),contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/plain'});
     }
     if(u.hostname!=='pefkhiqzsaraiomtdkwh.supabase.co')return route.abort();
     const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS'};
     if(method==='OPTIONS')return route.fulfill({status:204,headers});
     const select=u.searchParams.get('select');requests.push([method,u.pathname,select]);
     let data;
     if(u.pathname.endsWith('/wm_workspace_members'))data=approved?[{workspace_id:workspace,user_id:user}]:[];
     else if(u.pathname.endsWith('/wm_workspace_features')){assert.ok(approved);data=[{delta_upload:true}]}
     else if(u.pathname.endsWith('/wm_get_year_delta_v1')){
       assert.ok(approved);assert.equal(route.request().headers().authorization,'Bearer synthetic-access');
       const {p_base}=route.request().postDataJSON();assert.equal(p_base,r2);
       data={mode:'delta',updated_at:stamp,steps:steps.filter(x=>x.from===r2)};
     }else if(u.pathname.endsWith('/app_state')){
       assert.equal(method,'GET');data=select==='updated_at'?[{updated_at:stamp}]:[{data:remote,updated_at:stamp}];
     }else if(u.pathname.endsWith('/wm_device_status')){
       assert.ok(approved);if(method==='GET')data=[];else return route.fulfill({status:204,headers});
     }else return route.abort();
     return route.fulfill({json:data,headers});
   });
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   const synced=()=>page.locator('#syncLabel').filter({hasText:'Synchronisiert'}).waitFor();
   const sync=async revision=>{await page.locator('[data-page="settings"]').tap();await page.locator('#syncNowBtn').tap();await page.waitForFunction(({key,revision})=>JSON.parse(localStorage.getItem(key)).cloudRevision===revision,{key,revision});await synced();};
   await page.goto(origin+previous+'index.html');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});await synced();
   const before=await page.evaluate(k=>localStorage.getItem(k),key);
   await page.goto(origin+prefix+'index.html');await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});await synced();
   assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),before);
   change(7,r2);await sync(r2);
   if(approved)await page.waitForFunction(async({workspace,user,year})=>(await WMCloudBaseline.create({indexedDB,crypto}).read(workspace,user,year))?.revision==='2026-12-01T10:00:00.000002+00:00',{workspace,user,year});
   await page.reload();await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});await synced();
   change(9,r3);requests=[];await sync(r3);
   if(approved){assert.ok(requests.some(r=>r[1].endsWith('/wm_get_year_delta_v1')));assert.ok(!requests.some(r=>r[2]==='data,updated_at'))}
   else{assert.ok(requests.some(r=>r[2]==='data,updated_at'));assert.ok(!requests.some(r=>r[1].includes('/rpc/')))}
   const outcome=await page.evaluate(k=>{const r=JSON.parse(localStorage.getItem(k));return {total:r.state.purchaseEntries[0].total,photo:r.state.purchaseEntries[0].receiptPhoto.length,pending:r.pending.length}},key);
   assert.deepEqual(outcome,{total:9,photo:2430023,pending:0});
   await page.locator('[data-page="sales"]').tap();assert.equal(await page.locator('#reserveCreate').isVisible(),false);
   assert.deepEqual(errors,[]);await ctx.close();
  }
 }finally{await browser.close()}
});
