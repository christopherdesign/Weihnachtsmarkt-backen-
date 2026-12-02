/* Isolated sync planning: no network or production integration.
   Unknown fields remain in the full legacy state until a versioned server API
   supports the entire contract. Arrays retain order; no implicit deletion. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.WMDelta=factory()})(globalThis,function(){
'use strict';
const collections=['purchaseEntries','productionEntries','saleEntries','energyLogs','shopping','reservations'];
function canonical(x){if(Array.isArray(x))return x.map(canonical);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));return x}
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const bytes=x=>new TextEncoder().encode(JSON.stringify(x)).length;
function plan(before,after,revision){
 if(!before||!after||before.year!==after.year||typeof revision!=='string'||!revision)throw Error('WM_INVALID_DELTA_BASE');
 const changes=[],presence={};
 for(const kind of collections){
   if(Object.hasOwn(before,kind)&&!Array.isArray(before[kind])||Object.hasOwn(after,kind)&&!Array.isArray(after[kind]))throw Error('WM_INVALID_DELTA_COLLECTION');
   if(Object.hasOwn(before,kind)!==Object.hasOwn(after,kind))presence[kind]=Object.hasOwn(after,kind);
   const map=list=>{const m=new Map();for(const item of list||[]){if(typeof item.id!=='string'||!item.id||m.has(item.id))throw Error('WM_INVALID_ENTITY_ID');m.set(item.id,item)}return m};
   const a=map(before[kind]),b=map(after[kind]);
   for(const [id,value] of b){
     if(!a.has(id)){changes.push({kind,id,op:'insert',value});continue}
     const old=a.get(id);
     if(same(old,value))continue;
     // Keep unchanged photos out of an edit patch. Explicit removal is a field deletion.
     const set={},remove=[];
     for(const k of Object.keys(value))if(!same(old[k],value[k]))Object.defineProperty(set,k,{value:value[k],enumerable:true});
     for(const k of Object.keys(old))if(!Object.hasOwn(value,k))remove.push(k);
     changes.push({kind,id,op:'patch',set,remove});
   }
   for(const id of a.keys())if(!b.has(id))changes.push({kind,id,op:'delete'});
   const previousOrder=[...a.keys()],nextOrder=[...b.keys()];
   if(!same(previousOrder.filter(id=>b.has(id)).concat(nextOrder.filter(id=>!a.has(id))),nextOrder))changes.push({kind,op:'order',ids:nextOrder});
 }
 const extra={set:{},remove:[]};
 for(const k of Object.keys(after))if(!collections.includes(k)&&!same(before[k],after[k]))Object.defineProperty(extra.set,k,{value:after[k],enumerable:true});
 for(const k of Object.keys(before))if(!collections.includes(k)&&!Object.hasOwn(after,k))extra.remove.push(k);
 const payload={schema:1,year:after.year,baseRevision:revision,changes,extra,presence};
 return {payload,deltaBytes:bytes(payload),fullBytes:bytes(after)};
}
// Strictly reconstruct only a contiguous, bounded chain on the exact confirmed
// cloud snapshot. Never apply remote patches directly to unsynced local edits.
function revision(value){
 if(typeof value!=='string')throw Error('WM_DELTA_REVISION');
 const m=value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/);
 if(!m)throw Error('WM_DELTA_REVISION');
 return m[1]+'.'+(m[2]||'').padEnd(6,'0')+'Z';
}
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const copy=x=>JSON.parse(JSON.stringify(x));
const define=(o,k,v)=>Object.defineProperty(o,k,{value:copy(v),enumerable:true,writable:true,configurable:true});
function validItems(list){
 if(!Array.isArray(list)||list.some(e=>!object(e)||typeof e.id!=='string'||!e.id)||new Set(list.map(e=>e.id)).size!==list.length)throw Error('WM_DELTA_ITEMS');
}
function apply(base,patch,stamp){
 if(!object(base)||!object(patch)||patch.schema!==1||patch.year!==base.year||revision(patch.baseRevision)!==revision(stamp)||!Array.isArray(patch.changes)||patch.changes.length>2000||!object(patch.presence)||!object(patch.extra)||!object(patch.extra.set)||!Array.isArray(patch.extra.remove))throw Error('WM_DELTA_PATCH');
 const doc=copy(base);
 for(const [k,v] of Object.entries(patch.presence)){
   if(!collections.includes(k)||typeof v!=='boolean')throw Error('WM_DELTA_PRESENCE');
   if(v&&!Object.hasOwn(doc,k))define(doc,k,[]);
 }
 for(const change of patch.changes){
   if(!object(change)||!collections.includes(change.kind))throw Error('WM_DELTA_COLLECTION');
   const arr=doc[change.kind];validItems(arr);
   if(change.op==='order'){
     if(!Array.isArray(change.ids)||change.ids.length!==arr.length||new Set(change.ids).size!==arr.length||change.ids.some(id=>!arr.some(e=>e.id===id)))throw Error('WM_DELTA_ORDER');
     doc[change.kind]=change.ids.map(id=>arr.find(e=>e.id===id));continue;
   }
   if(typeof change.id!=='string'||!change.id)throw Error('WM_DELTA_ID');
   const i=arr.findIndex(e=>e.id===change.id);
   if(change.op==='insert'&&i<0&&object(change.value)&&change.value.id===change.id)arr.push(copy(change.value));
   else if(change.op==='delete'&&i>=0)arr.splice(i,1);
   else if(change.op==='patch'&&i>=0&&object(change.set)&&Array.isArray(change.remove)&&!Object.hasOwn(change.set,'id')&&change.remove.every(k=>typeof k==='string'&&k!=='id')){
     for(const [k,v] of Object.entries(change.set))define(arr[i],k,v);
     for(const k of change.remove)delete arr[i][k];
   }else throw Error('WM_DELTA_OPERATION');
 }
 for(const [k,v] of Object.entries(patch.presence))if(!v){if((doc[k]||[]).length)throw Error('WM_DELTA_NONEMPTY_REMOVE');delete doc[k]}
 const extraKey=k=>typeof k==='string'&&k!=='year'&&!collections.includes(k);
 for(const [k,v] of Object.entries(patch.extra.set)){if(!extraKey(k))throw Error('WM_DELTA_RESERVED_KEY');define(doc,k,v)}
 for(const k of patch.extra.remove){if(!extraKey(k))throw Error('WM_DELTA_RESERVED_KEY');delete doc[k]}
 for(const kind of collections)if(Object.hasOwn(doc,kind))validItems(doc[kind]);
 return doc;
}
function applyChain(base,baseRevision,response){
 if(!object(response)||response.mode!=='delta'||!Array.isArray(response.steps)||response.steps.length>32||bytes(response)>900000)throw Error('WM_DELTA_CHAIN');
 let doc=base,stamp=revision(baseRevision);
 for(const step of response.steps){
   if(!object(step)||revision(step.from)!==stamp||revision(step.to)<=stamp)throw Error('WM_DELTA_GAP');
   doc=apply(doc,step.patch,stamp);stamp=revision(step.to);
 }
 if(stamp!==revision(response.updated_at))throw Error('WM_DELTA_FINAL');
 return {data:doc,updated_at:response.updated_at};
}
return {plan,apply,applyChain,revision};
});
