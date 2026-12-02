/* Disposable cloud baseline; never authoritative for local bookings. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.WMCloudBaseline=factory()})(globalThis,function(){
'use strict';
const ttl=604800000,maxBytes=8000000,maxRows=4;
function create({indexedDB,crypto,now=()=>Date.now(),name='wm-cloud-baseline-v1'}){
 let opening=null;
 const digest=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),x=>x.toString(16).padStart(2,'0')).join('');
 function open(){
   if(!opening)opening=new Promise((resolve,reject)=>{
     if(!indexedDB||!crypto?.subtle){reject(Error('WM_CACHE_UNAVAILABLE'));return}
     const r=indexedDB.open(name,1);let failed=false;
     r.onupgradeneeded=()=>{r.result.createObjectStore('baseline')};
     r.onblocked=()=>{failed=true;reject(Error('WM_CACHE_BLOCKED'))};
     r.onerror=()=>reject(r.error);
     r.onsuccess=()=>{const db=r.result;if(failed){db.close();return}db.onversionchange=()=>{db.close();opening=null};resolve(db)};
   });
   return opening;
 }
 const key=(workspace,user,year)=>JSON.stringify([workspace,user,year]);
 async function bounded(work){
   let timer;try{return await Promise.race([Promise.resolve().then(work),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500)})])}catch(_error){return null}finally{clearTimeout(timer)}
 }
 async function read(workspace,user,year){
   return bounded(async()=>{
     const db=await open(),row=await new Promise((resolve,reject)=>{
       const tx=db.transaction('baseline','readonly'),r=tx.objectStore('baseline').get(key(workspace,user,year));
       r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);tx.onabort=()=>reject(tx.error);
     });
     if(!row||row.workspace!==workspace||row.user!==user||row.year!==year||typeof row.raw!=='string'||row.raw.length>maxBytes||!Number.isFinite(row.at)||row.at>now()||now()-row.at>ttl||typeof row.revision!=='string')return null;
     if(await digest(row.raw)!==row.sha)return null;
     const data=JSON.parse(row.raw);
     return data?.year===year?{data,revision:row.revision}:null;
   });
 }
 async function remember(workspace,user,year,row){
   return bounded(async()=>{
     if(row?.data?.year!==year||typeof row.updated_at!=='string')return false;
     const raw=JSON.stringify(row.data);if(new TextEncoder().encode(raw).length>maxBytes)return false;
     const value={workspace,user,year,revision:row.updated_at,raw,sha:await digest(raw),at:now()},db=await open();
     await new Promise((resolve,reject)=>{
       const tx=db.transaction('baseline','readwrite'),store=tx.objectStore('baseline'),k=key(workspace,user,year);
       tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
       store.put(value,k);
       const cursor=store.openCursor(),entries=[];
       cursor.onsuccess=()=>{const c=cursor.result;if(c){if(c.key!==k)entries.push({key:c.key,at:c.value.at});c.continue();return}
         entries.sort((a,b)=>b.at-a.at);for(const [i,e] of entries.entries())if(i>=maxRows-1||now()-e.at>ttl)store.delete(e.key);
       };
     });
     return true;
   });
 }
 return {read,remember};
}
return {create};
});
