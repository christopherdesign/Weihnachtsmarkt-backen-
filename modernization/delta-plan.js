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
return {plan};
});
