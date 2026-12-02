/* Cache ONLY immutable app assets; never cache API responses or user records. */
'use strict';
const base=new URL(self.registration.scope);
const allowed=['index.html','style.css','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations.js','reservations-ui.txt','startup-checkpoint.js','modernization/journal.js','modernization/delta-plan.js'];
const cacheName='wm-static-v1:'+base.href, manifestUrl=new URL('asset-manifest.json',base).href;
const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
self.addEventListener('install',event=>event.waitUntil((async()=>{
 if(!/^\/mobile-releases\/\d+\.\d+\.\d+\/$/.test(base.pathname))throw Error('Invalid release scope');
 const cache=await caches.open(cacheName);
 const previous=await cache.match(manifestUrl);
 try{
   if(previous&&await Promise.all(allowed.map(name=>cache.match(new URL(name,base).href))).then(rows=>rows.every(Boolean))){await self.skipWaiting();return}
   const r=await fetch(manifestUrl,{cache:'no-store',redirect:'error'});if(!r.ok)throw Error('Asset manifest missing');
   const manifest=await r.json();
   if(manifest.version!==base.pathname.split('/')[2]||!manifest.assets||Object.keys(manifest.assets).length!==allowed.length)throw Error('Invalid asset manifest');
   for(const name of allowed){
     const hash=manifest.assets[name];if(!/^[a-f0-9]{64}$/.test(hash||''))throw Error('Invalid asset digest');
     const url=new URL(name,base).href,res=await fetch(url,{cache:'no-store',redirect:'error'});
     if(!res.ok)throw Error('Asset missing: '+name);
     const data=await res.clone().arrayBuffer();
     if(data.byteLength>5000000||await sha(data)!==hash)throw Error('Asset hash mismatch: '+name);
     await cache.put(url,res);
   }
   await cache.put(manifestUrl,new Response(JSON.stringify(manifest),{headers:{'Content-Type':'application/json'}}));
   await self.skipWaiting();
 }catch(error){if(!previous)await caches.delete(cacheName);throw error}
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const u=new URL(event.request.url);if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))return;
 const name=u.pathname.slice(base.pathname.length);if(!allowed.includes(name))return;
 event.respondWith((async()=>{
   const cache=await caches.open(cacheName);
   if(await cache.match(manifestUrl)){const hit=await cache.match(new URL(name,base).href);if(hit)return hit}
   return fetch(event.request);
 })());
});
