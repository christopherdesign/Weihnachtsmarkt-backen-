'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {indexedDB}=require('fake-indexeddb');
const {open,legacyPlan}=require('../modernization/journal.js');
const {plan}=require('../modernization/delta-plan.js');
const raw=JSON.stringify({year:2026,purchaseEntries:[{id:'p',receiptPhoto:'A'.repeat(2430000)}]});
const name=()=> 'wm-test-'+Math.random();
test('AP2: import exact legacy copies, retain original source and pending journal from another year',async()=>{
 const entries={'wm_backen_v2':raw,'wm_backen_year_2026':raw,'wm_backen_journal_v1_2025':JSON.stringify({state:{year:2025},pending:['old-offline'],details:{'old-offline':{at:'2025-11-01'}}})};
 const dbName=name(),db=await open(indexedDB,dbName);
 assert.deepEqual(await db.importLegacy(entries),{imported:2,alreadyImported:false});
 assert.deepEqual(await db.legacySnapshot(),entries);
 assert.equal((await db.read(2026)).record.state.purchaseEntries[0].receiptPhoto.length,2430000);
 assert.deepEqual((await db.read(2025)).record.pending,['old-offline']);
 db.close();const reopened=await open(indexedDB,dbName);
 assert.deepEqual(await reopened.importLegacy(entries),{imported:0,alreadyImported:true});
 assert.equal((await reopened.list()).length,2);
 assert.throws(()=>reopened.importLegacy({...entries,wm_backen_v2:raw+' '}),/WM_DIVERGENT/);
 reopened.close();
});
test('AP2: reject divergent legacy source, invalid year and cross-origin auth tokens',()=>{
 assert.throws(()=>legacyPlan({'wm_backen_v2':raw,'wm_backen_year_2026':raw+' '}),/DIVERGENT/);
 assert.throws(()=>legacyPlan({'wm_backen_year_2025':raw}),/INVALID_LEGACY_YEAR/);
 assert.throws(()=>legacyPlan({'wm_device_auth_session_v1':'synthetic-token'}),/UNEXPECTED_LEGACY_KEY/);
});
test('AP2: concurrent commits compare revision, stale write rejected, reopen keeps winner',async()=>{
 const dbName=name(),a=await open(indexedDB,dbName),b=await open(indexedDB,dbName);
 const record=id=>({state:{year:2026,purchaseEntries:[{id}]},pending:[id]});
 const results=await Promise.allSettled([a.commit(2026,record('one'),0),b.commit(2026,record('two'),0)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.match(results.find(x=>x.status==='rejected').reason.message,/STALE_LOCAL_REVISION/);
 const winner=results.find(x=>x.status==='fulfilled').value;
 a.close();b.close();const c=await open(indexedDB,dbName);
 assert.deepEqual(await c.read(2026),winner);c.close();
});
test('AP4: editing a purchase without changing its 2.43 MB photo sends only changed fields',()=>{
 const before=JSON.parse(raw),after=structuredClone(before);after.purchaseEntries[0].total=12.34;
 const x=plan(before,after,'revision-1');
 assert.equal(x.payload.changes.length,1);assert.deepEqual(x.payload.changes[0].set,{total:12.34});
 assert.ok(x.deltaBytes<1000);assert.ok(x.fullBytes>2400000);
 console.log('AP4 synthetic transfer '+x.fullBytes+' -> '+x.deltaBytes+' bytes');
});
test('AP4: insert, removal, reorder, changed photo and invalid duplicate IDs are explicit',()=>{
 const a={year:2026,purchaseEntries:[{id:'a',receiptPhoto:'old'},{id:'b'}]},b={year:2026,purchaseEntries:[{id:'c'},{id:'a',receiptPhoto:'new'}]};
 const x=plan(a,b,'r').payload;
 assert.deepEqual(x.changes.map(c=>c.op),['insert','patch','delete','order']);
 assert.deepEqual(x.changes.find(c=>c.op==='patch').set,{receiptPhoto:'new'});
 assert.throws(()=>plan(a,{...b,purchaseEntries:[{id:'c'},{id:'c'}]},'r'),/INVALID_ENTITY_ID/);
});
