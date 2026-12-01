const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const read=name=>readFileSync(join(__dirname,'../db-proposals',name),'utf8');
const workspace='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
const users=Array.from({length:5},(_,i)=>'10000000-0000-4000-8000-00000000000'+(i+1));
test('authenticated membership and device registry isolate all workspaces and four devices',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to anon,authenticated;
    create table public.app_state(workspace_id uuid, year int, data jsonb not null, updated_at timestamptz default now(),primary key(workspace_id,year));
    alter table public.app_state enable row level security;
    grant select,insert,update on public.app_state to anon,authenticated;
    create policy "workspace read app_state" on public.app_state for select using(true);
    create policy "workspace insert app_state" on public.app_state for insert with check(true);
    create policy "workspace update app_state" on public.app_state for update using(true) with check(true);`);
  for(const u of users)await db.query('insert into auth.users values($1)',[u]);
  for(const w of [workspace,other])await db.query("insert into public.app_state(workspace_id,year,data) values($1,2026,'{}')",[w]);
  await db.exec(read('v10.5.6-auth-device-registry.sql'));
  const migration=read('v10.5.6-auth-cutover.sql');
  await assert.rejects(db.exec(migration),/WM_WORKSPACE_MEMBERSHIP_INCOMPLETE/);
  await db.exec('rollback');
  for(const u of users.slice(0,4))await db.query('insert into public.wm_workspace_members values($1,$2)',[workspace,u]);
  await db.query('insert into public.wm_workspace_members values($1,$2)',[other,users[4]]);
  await db.exec(migration);
  const asUser=async u=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[u])};
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.app_state'),/permission denied/);
  await assert.rejects(db.query('select * from public.wm_device_status'),/permission denied/);
  for(let i=0;i<4;i++){
    await asUser(users[i]);
    assert.deepEqual((await db.query('select workspace_id::text as w from public.app_state')).rows,[{w:workspace}]);
    await db.query("insert into public.wm_device_status(workspace_id,device_id,user_id,app_version,pending_count,conflict_count) values($1,$2,$3,'10.5.6',1,0)",[workspace,'device-'+i,users[i]]);
    await assert.rejects(db.query("insert into public.wm_device_status(workspace_id,device_id,user_id,app_version,pending_count,conflict_count) values($1,'forged',$2,'10.5.6',0,0)",[workspace,users[4]]),/row-level security/);
    await assert.rejects(db.query('insert into public.wm_workspace_members values($1,$2)',[other,users[i]]),/permission denied/);
  }
  await asUser(users[0]);
  assert.equal((await db.query('select * from public.wm_device_status')).rows.length,4);
  assert.equal((await db.query("update public.wm_device_status set pending_count=0 where device_id='device-1'")).affectedRows,0);
  assert.equal((await db.query("update public.wm_device_status set pending_count=0 where device_id='device-0'")).affectedRows,1);
  assert.equal((await db.query("update public.app_state set data='{\"ok\":true}' where workspace_id=$1",[other])).affectedRows,0);
  assert.equal((await db.query("update public.app_state set data='{\"ok\":true}' where workspace_id=$1",[workspace])).affectedRows,1);
  await asUser(users[4]);
  assert.equal((await db.query('select * from public.wm_device_status')).rows.length,0);
  assert.deepEqual((await db.query('select workspace_id::text as w from public.app_state')).rows,[{w:other}]);
 }finally{await db.close()}
});

test('staged coexistence: member-only authenticated route, legacy sync preserved, reservation writes blocked until private cutover',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create table public.app_state(workspace_id uuid,year int,data jsonb not null,updated_at timestamptz not null default now(),primary key(workspace_id,year));
    alter table public.app_state enable row level security;
    grant select,insert,update on public.app_state to anon,authenticated;
    create policy test_workspace on public.app_state for all to anon,authenticated using(workspace_id::text=current_setting('wm.test_workspace')) with check(workspace_id::text=current_setting('wm.test_workspace'));`);
  for(const u of users.slice(0,2))await db.query('insert into auth.users values($1)',[u]);
  await db.exec(read('v10.5.6-auth-device-registry.sql'));
  await db.query('insert into public.wm_workspace_members values($1,$2)',[workspace,users[0]]);
  await db.exec(read('issue-5-stock-guard.sql').replace('__WM_WORKSPACE_UUID__',workspace));
  await db.exec(read('v10.5.6-staged-compat.sql').replace('__WM_WORKSPACE_UUID__',workspace));
  const initial={production:{cookie:2,horn:0,mixed:0},saleEntries:[]};
  await db.query('insert into public.app_state(workspace_id,year,data) values($1,2026,$2)',[workspace,initial]);
  const reservation={id:'synthetic',name:'Test',open:{cookie:1,horn:0,mixed:0},audit:[],pickups:[]};
  const patch=data=>db.query('update public.app_state set data=$1 where year=2026 returning data',[data]);
  await db.exec("set role anon;set wm.test_workspace='"+workspace+"'");
  const updated={...initial,purchaseEntries:[{id:'legacy',total:3}]};
  const firstLegacy=await patch(updated);
  assert.equal(firstLegacy.affectedRows,1);
  assert.deepEqual(firstLegacy.rows[0].data.reservations,[]);
  await assert.rejects(patch({...updated,saleEntries:[{id:'early-over',cookieQty:3}]}),/WM_STOCK_INSUFFICIENT/);
  await assert.rejects(patch({...updated,reservations:[reservation]}),/WM_RESERVATIONS_LEGACY_LOCK/);
  const asUser=async uid=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid])};
  await asUser(users[1]);assert.equal((await db.query('select * from public.app_state')).rows.length,0);
  assert.equal((await patch(initial)).affectedRows,0);
  await asUser(users[0]);assert.equal((await db.query('select * from public.app_state')).rows.length,1);
  assert.equal((await patch({...updated,reservations:[]})).affectedRows,1);
  await assert.rejects(patch({...updated,reservations:[reservation]}),/WM_RESERVATIONS_LEGACY_LOCK/);
  await assert.rejects(patch({...updated,reservations:[],saleEntries:[{id:'over',cookieQty:3}]}),/WM_STOCK_INSUFFICIENT/);
  await db.exec('reset role;set role anon');
  const legacyAfterNew=await patch({...updated,purchaseEntries:[{id:'legacy-after-new',total:4}]});
  assert.equal(legacyAfterNew.affectedRows,1);
  assert.deepEqual(legacyAfterNew.rows[0].data.reservations,[]);
  await assert.rejects(patch({...updated,saleEntries:[{id:'over-old',cookieQty:3}]}),/WM_STOCK_INSUFFICIENT/);
 }finally{await db.close()}
});
