const WORKSPACE_ID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Auth credentials deliberately use a different key from all data/export prefixes.
const WM_AUTH_SESSION_KEY='wm_device_auth_session_v1';
function createDeviceAuth({storage,request,base,key,now=()=>Date.now()}){
 let inflight=null,approved=null;
 const error=(message,status=403)=>Object.assign(new Error(message),{status,deviceAuth:true});
 const uuid=value=>typeof value==='string'&&WORKSPACE_ID_PATTERN.test(value);
 function session(){
   const raw=storage.getItem(WM_AUTH_SESSION_KEY);
   if(raw===null)return null;
   try{const s=JSON.parse(raw);
     if(!uuid(s.userId)||typeof s.accessToken!=='string'||!s.accessToken||
       typeof s.refreshToken!=='string'||!s.refreshToken||!Number.isFinite(s.expiresAt))throw Error();
     return s;
   }catch(_){throw error('Gerätesitzung beschädigt – bitte Freigabe prüfen');}
 }
 async function call(path,method='GET',body,token){
   const headers={apikey:key,'Content-Type':'application/json'};
   if(token)headers.Authorization='Bearer '+token;
   const response=await request(base+path,{method,headers,cache:'no-store',signal:AbortSignal.timeout(15000),...(body===undefined?{}:{body:JSON.stringify(body)})});
   if(!response.ok)throw error('Gerätefreigabe nicht verfügbar (HTTP '+response.status+')',response.status);
   return response.json();
 }
 function persist(result,prior){
   const userId=result?.user?.id||prior?.userId;
   const expiry=result?.expires_at??(Math.floor(now()/1000)+Number(result?.expires_in));
   if(!uuid(userId)||prior&&prior.userId!==userId||typeof result?.access_token!=='string'||!result.access_token||
     typeof result?.refresh_token!=='string'||!result.refresh_token||!Number.isFinite(expiry))throw error('Geräteidentität konnte nicht bestätigt werden');
   const next={userId,accessToken:result.access_token,refreshToken:result.refresh_token,expiresAt:expiry*1000};
   storage.setItem(WM_AUTH_SESSION_KEY,JSON.stringify(next));approved=null;return next;
 }
 function exclusive(fn){
   if(inflight)return inflight;
   const run=()=>fn();
   inflight=Promise.resolve().then(()=>globalThis.navigator?.locks?.request?
     globalThis.navigator.locks.request('wm-device-auth',run):run()).finally(()=>{inflight=null});
   return inflight;
 }
 async function enroll(){
   return exclusive(async()=>{
     const existing=session();if(existing)return existing.userId;
     const result=await call('/auth/v1/signup','POST',{data:{}});
     return persist(result).userId;
   });
 }
 async function authorize(workspace){
   if(!uuid(workspace))throw error('Kein bestätigter Arbeitsbereich');
   const s=await exclusive(async()=>{
     const current=session();if(!current)throw error('Gerät noch nicht freigegeben');
     if(current.expiresAt>now()+60000)return current;
     const fresh=await call('/auth/v1/token?grant_type=refresh_token','POST',{refresh_token:current.refreshToken});
     return persist(fresh,current);
   });
   if(!s?.accessToken)throw error('Gerätefreigabe erneut prüfen');
   if(approved?.workspace===workspace&&approved?.userId===s.userId&&approved?.token===s.accessToken&&approved.until>now())return s;
   const rows=await call('/rest/v1/wm_workspace_members?select=workspace_id,user_id&workspace_id=eq.'+encodeURIComponent(workspace)+'&user_id=eq.'+encodeURIComponent(s.userId),'GET',undefined,s.accessToken);
   if(!Array.isArray(rows)||!rows.some(r=>r.workspace_id===workspace&&r.user_id===s.userId))throw error('Gerät wartet auf einmalige Freigabe');
   approved={workspace,userId:s.userId,token:s.accessToken,until:now()+60000};
   return s;
 }
 return {enroll,authorize,userId:()=>session()?.userId||''};
}
let wmDeviceAuth;
function deviceAuth(){
 return wmDeviceAuth||(wmDeviceAuth=createDeviceAuth({storage:localStorage,request:(...args)=>fetch(...args),base:SUPABASE_URL,key:SUPABASE_KEY}));
}

(function(){
 const status=document.getElementById('setupStatus'),idLabel=document.getElementById('setupApprovalId'),register=document.getElementById('setupRegister');
 const backup=document.getElementById('setupCheckpointExport'),current=document.getElementById('setupCurrentExport');
 const ready=window.WMSetupCheckpointReady===true,live=location.hostname==='weihnachtsmarkt-backen.vercel.app';
 function update(){
   let id='';try{id=deviceAuth().userId()}catch(_error){status.textContent='Gerätesitzung bitte prüfen.';}
   idLabel.textContent=id||'Noch nicht registriert';
   register.textContent=id?'Freigabe prüfen':'Dieses Handy registrieren';
   register.disabled=!ready||!live||!navigator.onLine;
 }
 status.textContent=ready?'Lokale Sicherung geprüft. Bisherige App bleibt unverändert.':'Sicherung nicht bestätigt. Bisherige App bleibt aktiv; keine Gerätefreigabe möglich.';
 backup.disabled=!ready;current.disabled=false;
 backup.onclick=()=>window.WMStartupCheckpoint.downloadCopy().catch(()=>{status.textContent='Sicherung konnte nicht exportiert werden. App-Daten nicht löschen.'});
 current.onclick=()=>{
   try{
     const storage={};for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith('wm_backen_'))storage[key]=localStorage.getItem(key)}
     const json=JSON.stringify({format:'wm-device-diagnostics-v1',exportedAt:new Date().toISOString(),version:'10.5.6-setup',storage});
     const filename='weihnachtsmarkt-geraetesicherung.json';
     if(window.AndroidBridge?.saveJson){window.AndroidBridge.saveJson(filename,json);return}
     const url=URL.createObjectURL(new Blob([json],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   }catch(_error){status.textContent='Geräteexport fehlgeschlagen. App-Daten nicht löschen.'}
 };
 register.onclick=async()=>{
   if(!ready||!live||!navigator.onLine)return;
   register.disabled=true;
   try{
     const workspace=localStorage.getItem(WORKSPACE_KEY);
     if(!WORKSPACE_ID_PATTERN.test(workspace||''))throw Error('Arbeitsbereich bitte prüfen.');
     await deviceAuth().enroll();
     try{await deviceAuth().authorize(workspace);status.textContent='Gerät freigegeben. Bisherige App bleibt bis zum Hauptupdate aktiv.'}
     catch(e){status.textContent=e.deviceAuth&&e.status===403?'Gerät registriert – einmalige Freigabe erforderlich. Kennung privat mitteilen.':e.deviceAuth?e.message:'Freigabestatus nicht erreichbar.';}
   }catch(e){status.textContent=e.deviceAuth?e.message:'Registrierung nicht bestätigt. Bitte nicht wiederholt neu registrieren.';}
   finally{update()}
 };
 addEventListener('online',update);addEventListener('offline',update);update();
})();
