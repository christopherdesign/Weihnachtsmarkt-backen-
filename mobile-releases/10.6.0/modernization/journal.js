/* V10.6.0 isolated storage adapter. Not wired to the production app.
   All mutations await transaction completion before publishing a new revision. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.WMJournal=factory()})(globalThis,function(){
 'use strict';
 const STORE='years',META='metadata';
 const clone=x=>structuredClone(x);
 const yearOf=y=>{const n=Number(y);if(!Number.isInteger(n)||n<2020||n>2100)throw Error('WM_INVALID_YEAR');return n};
 function validate(record,year){
   if(!record||Number(record.state?.year)!==year||!Array.isArray(record.pending)||record.pending.some(id=>typeof id!=='string')||new Set(record.pending).size!==record.pending.length)
     throw Error('WM_INVALID_JOURNAL');
   // Persist the same JSON-compatible semantics used by export and the cloud.
   return JSON.parse(JSON.stringify(record));
 }
 function open(indexedDB,name='wm-journal-v2'){
   return new Promise((resolve,reject)=>{
     const req=indexedDB.open(name,1);let settled=false;
     const fail=e=>{if(!settled){settled=true;reject(e||Error('WM_DB_OPEN'))}};
     req.onupgradeneeded=()=>{req.result.createObjectStore(STORE);req.result.createObjectStore(META)};
     req.onerror=()=>fail(req.error);req.onblocked=()=>fail(Error('WM_DB_BLOCKED'));
     req.onsuccess=()=>{if(settled){req.result.close();return}settled=true;const db=req.result;db.onversionchange=()=>db.close();resolve(adapter(db))};
   });
 }
 function adapter(db){
   function tx(stores,mode,work){
     return new Promise((resolve,reject)=>{
       let tr,result,reason;
       try{tr=mode==='readwrite'?db.transaction(stores,mode,{durability:'strict'}):db.transaction(stores,mode)}
       catch(error){if(mode!=='readwrite'||!(error instanceof TypeError))return reject(error);try{tr=db.transaction(stores,mode)}catch(e){return reject(e)}}
       const abort=e=>{reason=e;try{tr.abort()}catch(_){reject(e)}};
       tr.oncomplete=()=>resolve(result);tr.onabort=()=>reject(reason||tr.error||Error('WM_TRANSACTION_ABORTED'));
       try{work(tr,value=>{result=value},abort)}catch(e){abort(e)}
     });
   }
   function read(year){year=yearOf(year);return tx([STORE],'readonly',(tr,done)=>{const r=tr.objectStore(STORE).get(year);r.onsuccess=()=>done(r.result||null)})}
   function list(){return tx([STORE],'readonly',(tr,done)=>{const r=tr.objectStore(STORE).getAll();r.onsuccess=()=>done(r.result)})}
   function commit(year,record,expectedRevision){
     year=yearOf(year);const data=validate(record,year);
     if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw Error('WM_INVALID_REVISION');
     return tx([STORE],'readwrite',(tr,done,abort)=>{
       const store=tr.objectStore(STORE),req=store.get(year);
       req.onsuccess=()=>{
         const current=req.result?.revision||0;
         if(current!==expectedRevision)return abort(Error('WM_STALE_LOCAL_REVISION'));
         const next={year,revision:current+1,record:data};
         store.put(next,year);done(next);
       };
     });
   }
   // Add only missing years, never overwrite a previously migrated journal.
   // Preserve the exact input snapshot in the same transaction. Source storage
   // remains untouched; the integration layer must verify before cleanup.
   function importLegacy(entries){
     const snapshot=clone(entries),plan=legacyPlan(snapshot);
     return tx([STORE,META],'readwrite',(tr,done,abort)=>{
       const records=tr.objectStore(STORE),meta=tr.objectStore(META);
       const prior=meta.get('legacy-v1');
       prior.onsuccess=()=>{
         if(prior.result){
           if(JSON.stringify(prior.result)!==JSON.stringify(snapshot))return abort(Error('WM_LEGACY_SOURCE_CHANGED'));
           done({imported:0,alreadyImported:true});return;
         }
         const years=Object.entries(plan);
         let pending=years.length;
         const finish=()=>{meta.add(snapshot,'legacy-v1');done({imported:years.length,alreadyImported:false})};
         if(!pending)return finish();
         for(const [key,record] of years){
           const year=Number(key),r=records.get(year);
           r.onsuccess=()=>{
             if(r.result)return abort(Error('WM_EXISTING_JOURNAL'));
             records.add({year,revision:1,record},year);
             if(--pending===0)finish();
           };
         }
       };
     });
   }
   function legacySnapshot(){return tx([META],'readonly',(tr,done)=>{const r=tr.objectStore(META).get('legacy-v1');r.onsuccess=()=>done(r.result||null)})}
   // Recovery never replaces or merges an existing database.
   function restoreEmpty(bundle){
     const verified=validateRecovery(bundle);
     return tx([STORE,META],'readwrite',(tr,done,abort)=>{
       const records=tr.objectStore(STORE),meta=tr.objectStore(META);
       const years=records.count(),metadata=meta.count();
       const start=()=>{
         if(years.readyState!=='done'||metadata.readyState!=='done')return;
         if(years.result!==0||metadata.result!==0)return abort(Error('WM_RECOVERY_TARGET_NOT_EMPTY'));
         for(const row of verified.years)records.add(row,row.year);
         meta.add(verified.legacySource,'legacy-v1');
         done({restored:verified.years.length,pending:verified.years.reduce((n,row)=>n+row.record.pending.length,0)});
       };
       years.onsuccess=start;metadata.onsuccess=start;
     });
   }
   return {read,list,commit,importLegacy,legacySnapshot,restoreEmpty,close:()=>db.close()};
 }
 function legacyPlan(entries){
   if(!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('WM_INVALID_LEGACY_SOURCE');
   const out={},legacy={};
   for(const [key,raw] of Object.entries(entries)){
     if(!/^wm_backen_(?:v2$|year_\d+$|journal_v1_\d+$)/.test(key))throw Error('WM_UNEXPECTED_LEGACY_KEY');
     if(typeof raw!=='string')throw Error('WM_INVALID_LEGACY_SOURCE');
     const value=JSON.parse(raw);
     if(key.includes('journal_v1_')){
       const year=yearOf(key.slice('wm_backen_journal_v1_'.length));out[year]=validate(value,year);
     }else{
       const year=yearOf(value?.year);
       if(key!=='wm_backen_v2'&&year!==yearOf(key.slice('wm_backen_year_'.length)))throw Error('WM_INVALID_LEGACY_YEAR');
       if(legacy[year]!==undefined&&legacy[year]!==raw)throw Error('WM_DIVERGENT_LEGACY_COPIES');
       legacy[year]=raw;
     }
   }
   for(const [key,raw] of Object.entries(legacy))if(!out[key])out[key]=validate({state:JSON.parse(raw),pending:[],cloudImportPending:true},Number(key));
   return out;
 }
 function validateRecovery(bundle){
   if(!bundle||bundle.format!=='wm-indexeddb-journal-v2'||!Array.isArray(bundle.years)||bundle.years.length>81||!bundle.legacySource||typeof bundle.legacySource!=='object'||Array.isArray(bundle.legacySource))throw Error('WM_INVALID_RECOVERY');
   const legacySource=Object.fromEntries(Object.entries(bundle.legacySource).sort(([a],[b])=>a<b?-1:a>b?1:0));
   const legacyYears=legacyPlan(legacySource);
   const seen=new Set(),years=bundle.years.map(row=>{
     if(!row||!Number.isInteger(row.year)||!Number.isSafeInteger(row.revision)||row.revision<1)throw Error('WM_INVALID_RECOVERY_ROW');
     const year=yearOf(row.year);
     if(seen.has(year))throw Error('WM_DUPLICATE_RECOVERY_YEAR');
     seen.add(year);
     const record=validate(row.record,year);
     if(record.pending.some(id=>!id))throw Error('WM_INVALID_RECOVERY_PENDING');
     if(record.details!==undefined&&(record.details===null||typeof record.details!=='object'||Array.isArray(record.details)))throw Error('WM_INVALID_RECOVERY_DETAILS');
     return {year,revision:row.revision,record};
   }).sort((a,b)=>a.year-b.year);
   if(Object.keys(legacyYears).some(year=>!seen.has(Number(year))))throw Error('WM_RECOVERY_YEAR_MISSING');
   return {years,legacySource};
 }
 function captureLegacy(storage){
   const keys=[];
   for(let i=0;i<storage.length;i++){
     const k=storage.key(i);if(/^wm_backen_(?:v2$|year_\d+$|journal_v1_\d+$)/.test(k||''))keys.push(k);
   }
   return Object.fromEntries(keys.sort().map(k=>[k,storage.getItem(k)]));
 }
 // Never overwrite the legacy source or accept an unnoticed old-version write.
 async function prepareBridge(indexedDB,storage,name='wm-journal-v2'){
   const db=await open(indexedDB,name);
   try{
     const source=captureLegacy(storage);
     await db.importLegacy(source);
     if(JSON.stringify(await db.legacySnapshot())!==JSON.stringify(source))throw Error('WM_LEGACY_VERIFY');
     const cache=new Map();
     for(const row of await db.list()){
       const year=yearOf(row.year);
       if(cache.has(year)||!Number.isSafeInteger(row.revision)||row.revision<1)throw Error('WM_INVALID_LOCAL_REVISION');
       validate(row.record,year);cache.set(year,row);
     }
     let busy=false,failure=null;
     return {
       years:()=>[...cache.keys()],
       read:year=>clone(cache.get(yearOf(year))?.record||null),
       active:()=>busy,error:()=>failure,
       async write(record){
         if(busy)throw Error('WM_LOCAL_WRITE_BUSY');
         busy=true;
         try{
           if(failure)throw failure;
           const current=captureLegacy(storage);
           if(Object.keys(current).length!==Object.keys(source).length||Object.keys(source).some(k=>source[k]!==current[k]))throw Error('WM_LEGACY_SOURCE_CHANGED');
           const year=yearOf(record.state?.year),old=cache.get(year);
           const saved=await db.commit(year,record,old?.revision||0);
           cache.set(year,saved);
           return clone(saved.record);
         }catch(e){failure=e;throw e}
         finally{busy=false}
       },
       exportRecords:async()=>({format:'wm-indexeddb-journal-v2',exportedAt:new Date().toISOString(),years:await db.list(),legacySource:await db.legacySnapshot()}),
       close:()=>db.close()
     };
   }catch(e){db.close();throw e}
 }
 return {open,legacyPlan,prepareBridge,captureLegacy,validateRecovery};
});
