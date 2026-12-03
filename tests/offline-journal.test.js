const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const src = readFileSync(join(__dirname, '../app1.txt'), 'utf8').split('const $=id=>')[0];
// Synthetic project fixture: never commit production snapshots or receipt photos.
const backup = {year:2026,family1:'Römer',family2:'Rusche',purchaseEntries:[
  {id:'existing',buyerKey:'family1',total:4,receiptPhoto:'synthetic-photo-fixture'}
]};
const year = backup.year;
function phone(store, network, runtime={}) {
  const label = {};
  const userId='10000000-0000-4000-8000-000000000001';
  const workspace='00000000-0000-4000-8000-000000000001';
  if(!store.has('wm_device_auth_session_v1')&&!runtime.noAuthFixture)store.set('wm_device_auth_session_v1',JSON.stringify({userId,accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:Date.now()+3600000}));
  const ctx = vm.createContext({
    Date, AbortSignal, URL, URLSearchParams, crypto:globalThis.crypto, Reservations:require('../reservations.js'),
    location:{hostname:'weihnachtsmarkt-backen.vercel.app',hash:'#workspace=00000000-0000-4000-8000-000000000001'},
    document:{querySelector:()=>null}, navigator:{onLine:false}, addEventListener(){},
    setTimeout(){return 1}, clearTimeout(){}, fetch:(url,options)=>{
      if(new URL(url).pathname==='/rest/v1/wm_workspace_members')return Promise.resolve({ok:true,json:async()=>[{workspace_id:workspace,user_id:userId}]});
      return network(url,options);
    },
    localStorage:{get length(){return store.size},key:i=>[...store.keys()][i],getItem:k=>store.get(k)??null,
      setItem(k,v){if(store.fail&&k.startsWith('wm_backen_journal'))throw Error('Quota');store.set(k,v)}},
    label, render(){},...runtime
  });
  vm.runInContext(src+'\nconst $=()=>label;',ctx);
  return expr=>vm.runInContext(expr,ctx);
}
const stored = () => new Map([['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify(backup)]]);
const add = (p,id) => p(`s.purchaseEntries.push({id:'${id}',buyerKey:'neutral',total:10});save()`);
test('offline purchase survives restart; failed storage does not confirm or leave a phantom purchase',()=>{
  const data=stored(), p=phone(data);
  add(p,'offline1');
  const reopened=phone(data);
  assert.equal(reopened(`readYearRecord(${year}).pending.length`),1);
  assert.equal(reopened("s.purchaseEntries.at(-1).id"),'offline1');
  data.fail=true;
  assert.throws(()=>add(reopened,'failed'),/Quota/);
  assert.equal(reopened("s.purchaseEntries.some(e=>e.id==='failed')"),false);
  assert.equal(phone(data)("s.purchaseEntries.at(-1).id"),'offline1');
});
test('two devices: offline reservation rejected safely, restart preserves details and retry books only once',async()=>{
  const fixture={...backup,production:{cookie:1,horn:0,mixed:0},reservations:[],saleEntries:[]};
  let remote={data:structuredClone(fixture),updated_at:'2026-11-16T18:47:45.839Z'};
  let writes=0, loseResponse=false;
  const net=async(url,{method='GET',body}={})=>{
    const q=new URL(url).searchParams;
    let rows=[];
    if(method==='GET')rows=[q.get('select')==='updated_at'?{updated_at:remote.updated_at}:structuredClone(remote)];
    if(method==='PATCH'&&q.get('updated_at')==='eq.'+remote.updated_at){
      remote=JSON.parse(body);writes++;rows=[{updated_at:remote.updated_at}];
      if(loseResponse){loseResponse=false;throw Error('Antwort verloren')}
    }
    return {ok:true,text:async()=>JSON.stringify(rows)};
  };
  const makeStore=()=>new Map([['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify(fixture)]]);
  const a=makeStore(),b=makeStore(),p=phone(a,net),second=phone(b,net);
  const book=(phone,id)=>phone(`(()=>{const cmd={type:'create',id:'op-${id}',reservationId:'${id}',name:'Test ${id}',date:'2026-11-19',at:nowIso(),quantities:{cookie:1,horn:0,mixed:0}};s=Reservations.apply(s,cmd);save(cmd)})()`);
  book(p,'a');book(second,'b');
  await p(`syncYear(${year})`);
  assert.equal(remote.data.reservations.length,1);
  assert.equal(await second(`syncYear(${year})`),'conflict');
  const reopened=phone(b,net);
  assert.equal(reopened(`readYearRecord(${year}).details['op-b'].customer`),'Test b');
  assert.equal(reopened(`readYearRecord(${year}).pending[0]`),'op-b');
  assert.equal(reopened('s.reservations[0].id'),'b');
  assert.equal(await reopened(`syncYear(${year})`),'conflict','no blind automatic replay');
  remote.data.production.cookie=2;
  remote.updated_at=new Date(Date.parse(remote.updated_at)+1000).toISOString();
  remote.data._sync.fieldClocks['production.cookie']=remote.updated_at;
  loseResponse=true;
  await assert.rejects(reopened(`syncYear(${year},true)`),/Antwort verloren/);
  assert.equal(remote.data.reservations.length,2);
  await reopened(`syncYear(${year},true)`);
  assert.equal(remote.data.reservations.filter(x=>x.id==='b').length,1);
  assert.equal(reopened(`readYearRecord(${year}).pending.length`),0);
  assert.equal(reopened(`readYearRecord(${year}).conflict`),null);
  assert.equal(remote.data.purchaseEntries[0].receiptPhoto,fixture.purchaseEntries[0].receiptPhoto);
  assert.equal(remote.data.saleEntries.length,0);
  assert.ok(writes>=2);
});
test('server stock rejection leaves direct sale and the original journal intact',async()=>{
 const fixture={...backup,production:{cookie:1,horn:0,mixed:0},reservations:[],saleEntries:[]};
 const memory=new Map([['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify(fixture)]]);
 const stamp='2026-11-18T12:00:00Z';
 const remote=structuredClone(fixture);
 let patches=0;
 const net=async(url,{method='GET'}={})=>{
   if(method==='PATCH'){
     patches++;
     return {ok:false,status:400,text:async()=>JSON.stringify({code:'23514',message:'WM_STOCK_INSUFFICIENT',details:'cookie'})};
   }
   return {ok:true,text:async()=>JSON.stringify([new URL(url).searchParams.get('select')==='updated_at'?{updated_at:stamp}:{data:remote,updated_at:stamp}])};
 };
 const device=phone(memory,net);
 device("s.saleEntries.push({id:'last-bucket',cookieQty:1,cookiePrice:15});save()");
 const before=JSON.parse(memory.get('wm_backen_journal_v1_'+year));
 assert.equal(await device(`syncYear(${year})`),'conflict');
 const after=JSON.parse(memory.get('wm_backen_journal_v1_'+year));
 assert.deepEqual(after.state,before.state);
 assert.deepEqual(after.pending,before.pending);
 assert.deepEqual(after.details[after.pending[0]].targets,[{label:'Verkauf',id:'last-bucket'}]);
 assert.equal(after.conflict.code,'WM_STOCK_INSUFFICIENT');
 assert.equal(await phone(memory,net)(`syncYear(${year})`),'conflict');
 assert.equal(patches,1);
 assert.deepEqual(remote,fixture);
});
test('four isolated journals merge; two clean polls fetch metadata only; historical photos stay intact',async()=>{
  let remote={data:structuredClone(backup),updated_at:'2026-11-16T18:47:45.839Z'};
  const log=[];
  const net=async(url,{method='GET',body}={})=>{
    const q=new URL(url).searchParams;
    log.push([method,q.get('select')]);
    let rows=[];
    if(method==='GET')rows=[q.get('select')==='updated_at'?{updated_at:remote.updated_at}:structuredClone(remote)];
    if(method==='PATCH'&&q.get('updated_at')==='eq.'+remote.updated_at){remote=JSON.parse(body);rows=[{updated_at:remote.updated_at}]}
    return {ok:true,text:async()=>JSON.stringify(rows)};
  };
  const data=Array.from({length:4},stored);
  data.forEach((d,i)=>add(phone(d,net),'purchase'+i));
  const devices=data.map(d=>phone(d,net));
  await Promise.all(devices.map(p=>p(`syncYear(${year})`)));
  await Promise.all(devices.map(p=>p(`syncYear(${year})`)));
  assert.equal(remote.data.purchaseEntries.length,backup.purchaseEntries.length+4);
  for(const p of devices)assert.equal(p(`readYearRecord(${year}).pending.length`),0);
  for(const old of backup.purchaseEntries)assert.equal(remote.data.purchaseEntries.find(e=>e.id===old.id).receiptPhoto,old.receiptPhoto);
  log.length=0;
  await devices[0](`syncYear(${year})`);
  await devices[0](`syncYear(${year})`);
  assert.deepEqual(log,[['GET','updated_at'],['GET','updated_at']]);
});

test('four offline device snapshots converge to the configured Cloer without touching history',async()=>{
  const actual={id:'device-218873e0-fb8b-428f-8989-edc625da705a',name:'Cloer',type:'Hörncheneisen',family:'Rusche',watts:800,ironCount:5};
  const auto={...actual,id:'dev-rusche-iron',name:'Cloer Hörncheneisen',ironCount:1};
  const separate={...actual,id:'unverified-same-name',ironCount:2};
  const sensitiveFields={id:'old-energy',deviceId:actual.id,watts:4000,powerPrice:.25,cost:.5,durationMs:1800000,family:'Rusche'};
  const fixture={...backup,energyLogs:[sensitiveFields],energyConfig:{prices:{Rusche:.25},devices:[actual,separate]}};
  let remote={data:structuredClone(fixture),updated_at:'2026-11-18T20:59:59.114Z'};
  const file=readFileSync(join(__dirname,'../app5.txt'),'utf8');
  const selectors=file.slice(file.indexOf(' const ruscheCloerDefaultId'),file.indexOf(' let manualDevices'));
  assert.ok(selectors.includes('function visibleEnergyDevices'));
  const net=async(url,{method='GET',body}={})=>{
    const q=new URL(url).searchParams;
    let rows=[];
    if(method==='GET')rows=[q.get('select')==='updated_at'?{updated_at:remote.updated_at}:structuredClone(remote)];
    if(method==='PATCH'&&q.get('updated_at')==='eq.'+remote.updated_at){remote=JSON.parse(body);rows=[{updated_at:remote.updated_at}]}
    return {ok:true,text:async()=>JSON.stringify(rows)};
  };
  const mem=[ [actual,separate], [actual,auto,separate], [auto,separate], [actual,separate] ].map(devices=>new Map([
    ['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify({...fixture,energyConfig:{...fixture.energyConfig,devices}})]
  ]));
  const loadPhone=state=>{const p=phone(state,net);p(selectors+"\nARRAY_KEYS.push('energyConfig.devices');");return p};
  const visible=p=>JSON.parse(p("JSON.stringify(visibleEnergyDevices(s.energyConfig.devices).map(d=>[d.id,d.ironCount]))"));
  const expected=[[actual.id,5],[separate.id,2]].sort();
  assert.deepEqual(visible(loadPhone(mem[1])).sort(),expected,'old duplicate is already hidden offline');
  mem.forEach((m,i)=>add(loadPhone(m),'offline-cloer-'+i));
  const clients=mem.map(loadPhone);
  for(const p of clients)await p(`syncYear(${year})`);
  for(const p of clients)await p(`syncYear(${year})`);
  for(const p of clients)assert.deepEqual(visible(p).sort(),expected);
  const historical=remote.data.energyLogs.find(x=>x.id===sensitiveFields.id);
  for(const [k,value] of Object.entries(sensitiveFields))assert.equal(historical[k],value,k);
  assert.equal(remote.data.energyLogs.length,1);
  assert.equal(remote.data.purchaseEntries.length,backup.purchaseEntries.length+4);
  assert.ok(remote.data.energyConfig.devices.some(d=>d.id===auto.id),'stale default can remain in raw data but cannot reappear in the UI');
});

test('cent ledger keeps neutral expense, settlement, posted energy and odd loss separate',()=>{
 const p=phone(stored());
 const full=readFileSync(join(__dirname,'../app1.txt'),'utf8');
 p(full.slice(full.indexOf('const isLegacyPurchase='),full.indexOf('function shopHTML(')));
 const result=JSON.parse(p(`JSON.stringify(accountingFor({family1:'Römer',family2:'Rusche',purchaseEntries:[
  {buyerKey:'family1',total:25.44},{buyerKey:'family2',total:63.150000000000006},
  {buyerKey:'neutral',total:515.17},{buyerKey:'neutral',total:515,kind:'settlement',settlementFrom:'family1'}
 ],saleEntries:[{cookieQty:1,cookiePrice:50,reservationId:'synthetic'}],
 energyLogs:[{family:'Römer',cost:.335},{family:'Rusche',cost:.105}],
 energyConfig:{devices:[{running:true,startAt:1,watts:1000}]}}))`));
 assert.equal(result.revenueCents,5000);
 assert.equal(result.purchaseCents,60376);
 assert.equal(result.costs.neutral,51517);
 assert.deepEqual(result.energy,{family1:34,family2:11,unassigned:0});
 assert.equal(result.profitCents,-55421);
 assert.deepEqual([result.share1,result.share2],[-27710,-27711]);
 assert.deepEqual([result.expense1,result.expense2],[2578,6326]);
 assert.deepEqual([result.balance1,result.balance2],[26368,-72885]);
});
test('stale or later edited copy does not resurrect a deleted purchase',()=>{
 const p=phone(stored());const remote={...backup,purchaseEntries:[],_sync:{tombstones:{purchaseEntries:{existing:'2026-11-20T12:00:00Z'}}}};
 const stale={...backup,purchaseEntries:[{...backup.purchaseEntries[0],_updatedAt:'2026-11-25T12:00:00Z'}]};
 assert.equal(p(`mergeStates(${JSON.stringify(stale)},${JSON.stringify(remote)},2026,'2026-11-20T12:00:00Z').purchaseEntries.length`),0);
});
test('six-week-old local purchase edit survives restart, API rejection and delete conflict',async()=>{
 const data=stored();
 const stamp='2026-11-25T00:00:00Z';
 const remote={...backup,purchaseEntries:[],_sync:{tombstones:{purchaseEntries:{existing:stamp}}}};
 let available=false;
 const net=async(url,{method='GET'}={})=>{
   assert.equal(method,'GET','conflict must not overwrite the cloud');
   if(!available)return {ok:false,status:503,text:async()=>'unavailable'};
   return {ok:true,text:async()=>JSON.stringify([new URL(url).searchParams.get('select')==='updated_at'?{updated_at:stamp}:{data:remote,updated_at:stamp}])};
 };
 const old=phone(data,net);old("s.purchaseEntries[0].total=7;save()");
 const journalKey='wm_backen_journal_v1_'+year, journal=JSON.parse(data.get(journalKey));
 journal.details[journal.pending[0]].at='2026-10-14T00:00:00Z';data.set(journalKey,JSON.stringify(journal));
 const latest=phone(data,net);
 await assert.rejects(latest(`syncYear(${year})`),/Cloud 503/);
 assert.equal(phone(data,net)("s.purchaseEntries[0].total"),7);
 available=true;
 assert.equal(await latest(`syncYear(${year})`),'conflict');
 const saved=JSON.parse(data.get(journalKey));
 assert.equal(saved.conflict.code,'WM_PURCHASE_DELETED');
 assert.equal(saved.pending.length,1);
 assert.equal(saved.state.purchaseEntries[0].receiptPhoto,'synthetic-photo-fixture');
 assert.equal(saved.details[saved.pending[0]].at,'2026-10-14T00:00:00Z');
});

test('successful cloud reads report contact; errors do not claim a confirmed revision',async()=>{
 let okay=false;const stamp='2026-11-20T12:00:00Z';
 const net=async(url)=>({ok:okay,status:503,text:async()=>okay?JSON.stringify([new URL(url).searchParams.get('select')==='updated_at'?{updated_at:stamp}:{data:backup,updated_at:stamp}]):'unavailable'});
 const mem=stored(),p=phone(mem,net);
 await assert.rejects(p('getCloudStamp(2026)'),/503/);
 assert.equal(p('deviceDiagnostics.lastConfirmedAt'),undefined);
 okay=true;
 assert.equal(await p('getCloudStamp(2026)'),stamp);
 assert.ok(p('deviceDiagnostics.lastContactAt'));
 assert.equal(p('deviceDiagnostics.lastConfirmedAt'),undefined);
});

test('sync has no idle polling, no clean write, and reuses acknowledged revision after restart',async()=>{
 const stamp='2026-11-20T12:00:00Z';
 const observed=[];
 const net=async(url,{method='GET'}={})=>{
   const select=new URL(url).searchParams.get('select');observed.push([method,select]);
   return {ok:true,text:async()=>JSON.stringify([select==='updated_at'?{updated_at:stamp}:{data:backup,updated_at:stamp}])};
 };
 const timerDelays=[];
 const runtime={navigator:{onLine:true},setTimeout(_,ms){timerDelays.push(ms);return timerDelays.length},clearTimeout(){}};
 const data=stored();
 const p=phone(data,net,runtime);
 p(`writeLocal(s,[])`);
 await p('initCloud()');
 assert.deepEqual(observed,[['GET','private_reservations,delta_upload'],['GET','updated_at'],['GET','data,updated_at']]);
 assert.deepEqual(timerDelays,[],'no periodic requests when idle');
 observed.length=0;
 await phone(data,net,runtime)('initCloud()');
 assert.deepEqual(observed,[['GET','private_reservations,delta_upload'],['GET','updated_at']],'only capability and revision metadata after restart; no year body');
 assert.deepEqual(timerDelays,[]);
});
test('quota errors do not poll; transient failures retry only pending work, with a cap',async()=>{
 const mem=stored(),timers=new Map();let counter=0,status=503;
 const net=async()=>({ok:false,status,text:async()=>'unavailable'});
 const runtime={navigator:{onLine:false},setTimeout(fn,ms){timers.set(++counter,{fn,ms});return counter},clearTimeout(id){timers.delete(id)}};
 const p=phone(mem,net,runtime);add(p,'pending-before-error');
 p('navigator.onLine=true');
 await p('initCloud()');
 assert.deepEqual([...timers.values()].map(x=>x.ms),[15000]);
 for(const expected of [45000,120000,null]){
   const [id,timer]=[...timers.entries()][0];timers.delete(id);await timer.fn();
   assert.deepEqual([...timers.values()].map(x=>x.ms),expected===null?[]:[expected]);
 }
 status=402;await p('initCloud(true,true)');
 assert.equal(timers.size,0,'no automatic retries for quota exhaustion');
 assert.equal(p('readYearRecord(2026).pending.length'),1);
});

test('purchase edit saved during a cloud read survives a concurrent remote deletion',async()=>{
 const data=stored(), stamp='2026-11-25T00:00:00Z';
 const remote={...backup,purchaseEntries:[],_sync:{tombstones:{purchaseEntries:{existing:stamp}}}};
 let release,started;
 const gate=new Promise(resolve=>{release=resolve});
 const reading=new Promise(resolve=>{started=resolve});
 const net=async(url,{method='GET'}={})=>{
   assert.equal(method,'GET','do not resurrect a deleted purchase');
   const select=new URL(url).searchParams.get('select');
   if(select==='data,updated_at'){started();await gate}
   return {ok:true,text:async()=>JSON.stringify([select==='updated_at'?{updated_at:stamp}:{data:remote,updated_at:stamp}])};
 };
 const p=phone(data,net);
 p('writeLocal(s,[])');
 const syncing=p('syncYear(2026)');
 await reading;
 p('s.purchaseEntries[0].total=7;save()');
 release();await syncing;
 const saved=JSON.parse(data.get('wm_backen_journal_v1_'+year));
 assert.equal(saved.pending.length,1);
 assert.equal(saved.conflict.code,'WM_PURCHASE_DELETED');
 assert.deepEqual(saved.conflict.ids,saved.pending);
 assert.equal(saved.state.purchaseEntries[0].total,7);
 assert.equal(saved.state.purchaseEntries[0].receiptPhoto,'synthetic-photo-fixture');
 assert.equal(await phone(data,net)('syncYear(2026)'),'conflict');
});

test('untrusted links never switch a bound workspace; an unbound local journal stays offline',async()=>{
 const mem=stored(),wrong='00000000-0000-4000-8000-000000000002';
 const unexpected=()=>{throw new Error('Unexpected cloud request')};
 const p=phone(mem,unexpected,{location:{hostname:'weihnachtsmarkt-backen.vercel.app',hash:'#workspace='+wrong}});
 assert.equal(p('workspaceId()'),'00000000-0000-4000-8000-000000000001');
 assert.equal(p('bindWorkspace('+JSON.stringify(wrong)+')'),'different');
 assert.equal(mem.get('wm_backen_workspace_id'),'00000000-0000-4000-8000-000000000001');
 mem.delete('wm_backen_workspace_id');
 const unbound=phone(mem,unexpected,{navigator:{onLine:true}});
 assert.equal(unbound('workspaceId()'),'');
 assert.equal(unbound('bindWorkspace('+JSON.stringify(wrong)+')'),'unverified');
 add(unbound,'retained-unbound');
 await unbound('initCloud()');
 assert.equal(unbound('readYearRecord(2026).pending.length'),1);
 assert.equal(mem.has('wm_backen_workspace_id'),false);
});

test('AI release audit: four offline producers preserve every bucket after simultaneous reconnect and restart',async()=>{
 const initial={...backup,production:{cookie:5,horn:4,mixed:3},productionHistoryMigrated:true,productionEntries:[
   {id:'initial-production',cookieQty:5,hornQty:4,mixedQty:3,date:'2026-10-01',createdAt:'2026-10-01T10:00:00Z'}]};
 let remote={data:structuredClone(initial),updated_at:'2026-10-01T10:01:00Z'};
 const log=[];
 const net=async(url,{method='GET',body}={})=>{
   const q=new URL(url).searchParams;
   log.push([method,q.get('select')]);
   let rows=[];
   if(method==='GET')rows=[q.get('select')==='updated_at'?{updated_at:remote.updated_at}:structuredClone(remote)];
   if(method==='PATCH'&&q.get('updated_at')==='eq.'+remote.updated_at){remote=JSON.parse(body);rows=[{updated_at:remote.updated_at}]}
   return {ok:true,text:async()=>JSON.stringify(rows)};
 };
 const amounts=[[2,0,1],[3,2,0],[1,1,1],[4,0,2]];
 const data=amounts.map(()=>new Map([['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify(initial)]]));
 data.forEach((mem,i)=>{
   const [c,h,m]=amounts[i],p=phone(mem,net);
   p(`s.production.cookie+=${c};s.production.horn+=${h};s.production.mixed+=${m};s.productionEntries.push({id:'offline-batch-${i}',cookieQty:${c},hornQty:${h},mixedQty:${m},date:'2026-10-02'});save()`);
 });
 const devices=data.map(mem=>phone(mem,net));
 await Promise.all(devices.map(p=>p('syncYear(2026)')));
 await Promise.all(devices.map(p=>p('syncYear(2026)')));
 assert.equal(remote.data.productionEntries.length,5,'all unique batch records survive');
 const expected={cookie:15,horn:7,mixed:7};
 assert.deepEqual(remote.data.production,expected,'aggregate matches the sum of unique batches');
 for(const p of devices){
   assert.equal(p('readYearRecord(2026).pending.length'),0);
   assert.deepEqual(JSON.parse(p('JSON.stringify(s.production)')),expected);
 }
 log.length=0;
 await Promise.all(data.map(mem=>phone(mem,net)('syncYear(2026)')));
 assert.ok(log.every(([method,select])=>method==='GET'&&select==='updated_at'),'clean restart only reads revision metadata');
 assert.equal(remote.data.purchaseEntries[0].receiptPhoto,initial.purchaseEntries[0].receiptPhoto);
});

test('AI release audit: historic discrepancy is preserved, not repaired by a routine sync',()=>{
 const p=phone(stored());
 const old={...backup,productionHistoryMigrated:true,production:{cookie:3,horn:0,mixed:0},productionEntries:[{id:'base',cookieQty:5,hornQty:0,mixedQty:0}]};
 const a={...old,production:{cookie:4,horn:0,mixed:0},productionEntries:[...old.productionEntries,{id:'batch-a',cookieQty:1,hornQty:0,mixedQty:0}]};
 const b={...old,production:{cookie:5,horn:0,mixed:0},productionEntries:[...old.productionEntries,{id:'batch-b',cookieQty:2,hornQty:0,mixedQty:0}]};
 const result=JSON.parse(p(`JSON.stringify(mergeStates(${JSON.stringify(a)},${JSON.stringify(b)},2026,'2026-11-25T00:00:00Z'))`));
 assert.equal(result.productionEntries.length,3);
 assert.equal(result.production.cookie,6,'old -2 discrepancy remains; new 3 buckets are preserved');
});
test('AI release audit: incompatible historic production totals retain new local bookings for review',async()=>{
 const initial={...backup,productionHistoryMigrated:true,production:{cookie:5,horn:0,mixed:0},productionEntries:[{id:'base',cookieQty:5,hornQty:0,mixedQty:0}]};
 const remote={...initial,production:{cookie:3,horn:0,mixed:0}};
 const stamp='2026-11-25T00:00:00Z';
 const data=new Map([['wm_backen_workspace_id','00000000-0000-4000-8000-000000000001'],['wm_backen_active_year',String(year)],['wm_backen_year_'+year,JSON.stringify(initial)]]);
 const net=async(url,{method='GET'}={})=>{
   assert.equal(method,'GET','do not write an uncertain inventory baseline');
   return {ok:true,text:async()=>JSON.stringify([new URL(url).searchParams.get('select')==='updated_at'?{updated_at:stamp}:{data:remote,updated_at:stamp}])};
 };
 const p=phone(data,net);
 p("s.production.cookie+=2;s.productionEntries.push({id:'new-batch',cookieQty:2,hornQty:0,mixedQty:0});save()");
 assert.equal(await p('syncYear(2026)'),'conflict');
 const saved=JSON.parse(data.get('wm_backen_journal_v1_'+year));
 assert.equal(saved.conflict.code,'WM_PRODUCTION_HISTORY_MISMATCH');
 assert.equal(saved.state.production.cookie,7);
 assert.equal(saved.state.productionEntries.at(-1).id,'new-batch');
 assert.equal(saved.pending.length,1);
 assert.equal(await phone(data,net)('syncYear(2026)'),'conflict');
});

test('passwordless enrollment: no automatic account or cloud writes, explicit approval and durable session',async()=>{
 const p=phone(new Map(),()=>{throw Error('unexpected network')},{noAuthFixture:true});
 const result=await p(`(async()=>{
  const uid='10000000-0000-4000-8000-000000000001',w='00000000-0000-4000-8000-000000000001';
  let time=1000000,allowed=false,signups=0,refreshes=0;
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
  const request=async(url,options)=>{
    if(url.endsWith('/signup')){signups++;return {ok:true,json:async()=>({user:{id:uid},access_token:'access',refresh_token:'refresh',expires_in:3600})}}
    if(url.includes('grant_type=refresh_token')){refreshes++;return {ok:true,json:async()=>({user:{id:uid},access_token:'next-access',refresh_token:'next-refresh',expires_in:3600})}}
    if(!options.headers.Authorization.startsWith('Bearer '))throw Error('no auth');
    return {ok:true,json:async()=>allowed?[{workspace_id:w,user_id:uid}]:[]}
  };
  const make=()=>createDeviceAuth({storage,request,base:'https://synthetic.invalid',key:'public',now:()=>time});
  const auth=make();
  let refused=0;try{await auth.authorize(w)}catch(e){refused++}
  if(signups!==0)throw Error('automatic signup');
  await auth.enroll();await auth.enroll();
  try{await auth.authorize(w)}catch(e){refused++}
  allowed=true;
  const first=await auth.authorize(w);
  time+=3600001;const refreshed=await make().authorize(w);
  return JSON.stringify({signups,refreshes,refused,first:first.userId,last:refreshed.userId,token:refreshed.accessToken,exportable:[...store.keys()].some(k=>k.startsWith('wm_backen_'))});
 })()`);
 assert.deepEqual(JSON.parse(result),{signups:1,refreshes:1,refused:2,first:'10000000-0000-4000-8000-000000000001',last:'10000000-0000-4000-8000-000000000001',token:'next-access',exportable:false});
});

test('staged release: unregistered device retains legacy sync without an automatic signup',async()=>{
 const mem=stored();
 const calls=[];
 const p=phone(mem,async(url,options)=>{
   calls.push({path:new URL(url).pathname,auth:options.headers.Authorization});
   return {ok:true,text:async()=>JSON.stringify([])};
 },{noAuthFixture:true});
 assert.equal(p('reservationsWritable()'),false);
 await p("cloudRequest('app_state?select=updated_at')");
 assert.equal(calls.length,1);
 assert.equal(calls[0].path,'/rest/v1/app_state');
 assert.equal(calls[0].auth,p("'Bearer '+SUPABASE_KEY"));
 assert.equal(mem.has('wm_device_auth_session_v1'),false);
});

test('audit: JSON object key order is irrelevant, but array order and changed receipts are not',()=>{
 const p=phone(stored());
 assert.equal(p("same({z:1,nested:{a:2,b:3},omitted:undefined},{nested:{b:3,a:2},z:1})"),true);
 assert.equal(p("same([1,2],[2,1])"),false);
 assert.equal(p("same({receiptPhoto:'a'},{receiptPhoto:'b'})"),false);
 assert.equal(p("same({a:null},{})"),false);
});
test('audit: a year import cannot silently move bookings to the active year or import a multi-year export',()=>{
 const p=phone(stored());
 assert.equal(p("validateYearImport({year:2026,purchaseEntries:[{id:'p'}]},2026).purchaseEntries[0].id"),'p');
 assert.throws(()=>p("validateYearImport({year:2025,purchaseEntries:[]},2026)"),/2025/);
 assert.throws(()=>p("validateYearImport({purchaseEntries:[]},2026)"),/Abrechnungsjahr/);
 assert.throws(()=>p("validateYearImport({year:2026,purchaseEntries:[null]},2026)"),/Buchungslisten/);
 assert.throws(()=>p("validateYearImport({format:'wm-device-diagnostics-v1',year:2026,purchaseEntries:[]},2026)"),/mehrere Jahre/);
 assert.equal(p("s.year"),2026);
});

test('AP3: minimal device report requires authorization, contains no receipt data and deduplicates unchanged events',async()=>{
 const p=phone(stored());
 const out=await p(`(async()=>{
  let authorized=false,rows=[],calls=[];
  const authorize=async()=>{if(!authorized)throw Error('not approved');return {userId:'synthetic-member',accessToken:'synthetic-token'}};
  const request=async(path,options,session)=>{
   calls.push({path,body:options.body,method:options.method||'GET'});
   if(session.userId!=='synthetic-member')throw Error('auth');
   if(options.method==='POST')rows=[{user_id:'synthetic-member',device_id:'device'}];
   return options.method?null:rows;
  };
  const rep=createDeviceReporter({authorize,request});
  const fields={display_name:'Test',family_key:'family1',app_version:'10.6.0-dev',pending_count:1,conflict_count:0,receiptPhoto:'must-never-send',refreshToken:'secret'};
  let refused=false;try{await rep.report('workspace','device',fields)}catch(e){refused=true}
  const before=calls.length;authorized=true;
  await rep.report('workspace','device',fields);
  await rep.report('workspace','device',fields);
  await rep.report('workspace','device',{...fields,pending_count:0});
  return JSON.stringify({refused,before,calls});
 })()`);
 const data=JSON.parse(out);
 assert.equal(data.refused,true);assert.equal(data.before,0);
 assert.deepEqual(data.calls.map(c=>c.method),['GET','POST','GET','PATCH']);
 assert.equal(data.calls[3].body.pending_count,0);
 assert.ok(!JSON.stringify(data).includes('must-never-send'));
 assert.ok(!JSON.stringify(data).includes('secret'));
 assert.equal(data.calls[3].body.user_id,undefined);
});
test('AP5: historical overnight energy and explicit zero tariff remain stable after changing current settings',()=>{
 const p=phone(stored());
 const full=readFileSync(join(__dirname,'../app1.txt'),'utf8');
 p(full.slice(full.indexOf('const isLegacyPurchase='),full.indexOf('function shopHTML(')));
 const result=JSON.parse(p(`JSON.stringify((()=>{
  const past={start:'23:30',end:'00:30',watts:2400,powerPrice:.25};
  const settings={powerPrice:.6,energyConfig:{prices:{A:0},devices:[{running:true,startAt:Date.now()-3600000,watts:1000,family:'A'}]}};
  return {minutes:logMinutes(past),kwh:energyLogKwh(past,settings),cost:energyLogCost(past,settings),current:flexibleRunningEnergyCost(settings),rate:rateOr(0,.25)};
 })())`));
 assert.deepEqual(result,{minutes:60,kwh:2.4,cost:.6,current:0,rate:0});
});

test('AP4 client: use exact cloud baseline across upload/restart, gap fallback, no clean full download or pending loss',async()=>{
 const delta=require('../modernization/delta-plan.js');
 const w='00000000-0000-4000-8000-000000000001';
 const r1='2026-11-16T18:47:45.000001+00:00',r2='2026-11-16T18:47:45.000002+00:00',r3='2026-11-16T18:47:45.000003+00:00',r4='2026-11-16T18:47:45.000004+00:00';
 const initial={...backup,production:{cookie:2,horn:0,mixed:0},saleEntries:[],reservations:[],purchaseEntries:[{...backup.purchaseEntries[0],receiptPhoto:'A'.repeat(2430000),_updatedAt:r1}]};
 let remote=structuredClone(initial),stamp=r1,steps=[],log=[],gap=false,record={state:initial,pending:[],cloudWorkspaceId:w,cloudRevision:r1,cloudBase:{revision:r1,data:initial}};
 const bridge={read:()=>structuredClone(record),years:()=>[year],error:()=>null,write:async data=>{record=JSON.parse(JSON.stringify(data));return record}};
 function change(data,to){
   steps.push({from:stamp,to,patch:delta.plan(remote,data,stamp).payload});
   remote=structuredClone(data);stamp=to;
 }
 const net=async(url,{method='GET',body}={})=>{
   const u=new URL(url),select=u.searchParams.get('select');log.push([method,u.pathname,select]);
   let result;
   if(u.pathname.endsWith('/wm_get_year_delta_v1')){
     const {p_base}=JSON.parse(body);
     result=gap?{mode:'full_required'}:{mode:'delta',updated_at:stamp,steps:steps.filter(x=>delta.revision(x.from)>=delta.revision(p_base))};
   }else if(u.pathname.endsWith('/wm_apply_year_delta_v1')){
     const {p_base,p_delta}=JSON.parse(body);
     assert.equal(p_base,stamp);change(delta.apply(remote,p_delta,stamp),r3);result=[{updated_at:stamp}];
   }else if(select==='updated_at')result=[{updated_at:stamp}];
   else if(select==='data,updated_at')result=[{data:remote,updated_at:stamp}];
   else throw Error('unexpected '+u.pathname+' '+select);
   return {ok:true,text:async()=>JSON.stringify(result)};
 };
 const create=()=>{
   const p=phone(stored(),net,{WMJournalBridge:bridge,WMDelta:delta});
   p(`wmApprovedWorkspace=workspaceId();wmFeatures={workspace:workspaceId(),delta_upload:true,private_reservations:true}`);
   return p;
 };
 const p=create();
 change({...remote,purchaseEntries:[{...remote.purchaseEntries[0],total:7,_updatedAt:r2}]},r2);
 await p(`syncYear(${year})`);
 assert.equal(record.cloudBase.revision,r2);assert.equal(record.state.purchaseEntries[0].total,7);
 assert.ok(log.some(x=>x[1].endsWith('/wm_get_year_delta_v1')));assert.ok(!log.some(x=>x[2]==='data,updated_at'));
 log=[];
 await p("s.purchaseEntries.push({id:'local-new',buyerKey:'neutral',total:11});save()");
 assert.equal(record.pending.length,1);
 await p(`syncYear(${year})`);
 assert.equal(record.pending.length,0);assert.equal(record.cloudRevision,r3);assert.equal(record.cloudBase.revision,r2);
 assert.ok(log.some(x=>x[1].endsWith('/wm_apply_year_delta_v1')));assert.ok(!log.some(x=>x[2]==='data,updated_at'));
 log=[];
 const reopened=create();await reopened(`syncYear(${year})`);
 assert.deepEqual(log.map(x=>x[2]),['updated_at']);
 change({...remote,purchaseEntries:[...remote.purchaseEntries,{id:'remote-new',total:5,_updatedAt:r4}]},r4);
 log=[];await reopened(`syncYear(${year})`);
 assert.equal(record.cloudBase.revision,r4);assert.ok(record.state.purchaseEntries.some(e=>e.id==='local-new'));assert.ok(record.state.purchaseEntries.some(e=>e.id==='remote-new'));
 assert.equal(record.state.purchaseEntries.find(e=>e.id==='existing').receiptPhoto.length,2430000);
 assert.ok(!log.some(x=>x[2]==='data,updated_at'));
 gap=true;const r5='2026-11-16T18:47:45.000005+00:00';
 change({...remote,note:'gap'},r5);log=[];
 await reopened(`syncYear(${year})`);
 assert.equal(log.filter(x=>x[2]==='data,updated_at').length,1);assert.equal(record.cloudBase.revision,r5);assert.equal(record.pending.length,0);
});

test('Delta flag revoked during upload: retry ordinary CAS without losing pending journal',async()=>{
 const delta=require('../modernization/delta-plan.js');
 const w='00000000-0000-4000-8000-000000000001';
 const r1='2026-11-16T18:47:45.000001+00:00',r2='2026-11-16T18:47:45.000002+00:00';
 const initial={...backup,production:{cookie:2,horn:0,mixed:0},saleEntries:[],reservations:[],purchaseEntries:[{...backup.purchaseEntries[0],receiptPhoto:'A'.repeat(2430000),_updatedAt:r1}]};
 let remote=structuredClone(initial),stamp=r1,record={state:initial,pending:[],cloudWorkspaceId:w,cloudRevision:r1,cloudBase:{revision:r1,data:initial}},rpc=0,patches=0;
 const bridge={read:()=>structuredClone(record),years:()=>[year],error:()=>null,write:async data=>{record=JSON.parse(JSON.stringify(data));return record}};
 const net=async(url,{method='GET',body}={})=>{
   const u=new URL(url),select=u.searchParams.get('select');let result;
   if(u.pathname.endsWith('/wm_get_year_delta_v1'))result={mode:'delta',updated_at:stamp,steps:[]};
   else if(u.pathname.endsWith('/wm_apply_year_delta_v1')){
     rpc++;assert.equal(record.pending.length,1);
     return {ok:false,status:403,text:async()=>JSON.stringify({message:'WM_DELTA_DISABLED'})};
   }else if(method==='PATCH'){
     patches++;assert.equal(record.pending.length,1);assert.equal(u.searchParams.get('updated_at'),'eq.'+stamp);
     remote=JSON.parse(body).data;stamp=r2;result=[{updated_at:stamp}];
   }else if(select==='updated_at')result=[{updated_at:stamp}];
   else if(select==='data,updated_at')result=[{data:remote,updated_at:stamp}];
   else throw Error('unexpected '+u.pathname+' '+select);
   return {ok:true,text:async()=>JSON.stringify(result)};
 };
 const p=phone(stored(),net,{WMJournalBridge:bridge,WMDelta:delta});
 p("wmApprovedWorkspace=workspaceId();wmFeatures={workspace:workspaceId(),delta_upload:true,private_reservations:false}");
 await p("s.purchaseEntries.push({id:'local-new',buyerKey:'neutral',total:11});save()");
 assert.equal(record.pending.length,1);
 await p(`syncYear(${year})`);
 assert.equal(rpc,1);assert.equal(patches,1);assert.equal(record.pending.length,0);
 assert.equal(record.cloudRevision,r2);assert.ok(remote.purchaseEntries.some(e=>e.id==='local-new'));
 assert.equal(p("wmFeatures.delta_upload"),false);assert.equal(p("reservationsWritable()"),false);
});
